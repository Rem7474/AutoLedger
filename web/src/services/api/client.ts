import { t } from '@/i18n'
import { newIdempotencyKey } from '@/services/offlineQueue'
import { apiErrorMessage, asNetworkError, NetworkError, SignedOutError, StaleWriteError } from '@/services/apiError'
import { noteSavedData, reportReached, reportUnreachable, serverReachable } from '@/services/reachability'
import { isSavedEndpoint, readSaved, savedReadsAccount, saveRead } from '@/services/savedReads'
import { fetchWithSessionRefresh, isPublicAuthRequest } from '@/services/sessionFetch'

export const BASE_URL = '/api'
export const SESSION_CHECK = '/auth/me'

// How long a silent server is waited for once it is known to be silent, and by the session check that opens the app
export const UNREACHABLE_TIMEOUT_MS = 8000
// What a proxy answers in the place of a server that is down
const GATEWAY_FAILURES = [502, 503, 504]


// The access and refresh tokens live exclusively in HttpOnly cookies set by the API
// (see internal/handlers/auth_handler.go) — JS never reads or stores them, which removes
// them as an XSS exfiltration target compared to localStorage.

function getHeaders(body?: any): HeadersInit {
  const headers: Record<string, string> = {}
  if (!(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json'
  }
  return headers
}

export async function request<T>(endpoint: string, options: RequestInit = {}, offlineLabel?: string): Promise<T> {
  const idempotencyKey = offlineLabel ? newIdempotencyKey() : undefined
  // Keep the owner from the start of the request, even if login changes before a network failure.
  const accountId = offlineLabel ? (await import('@/stores/auth')).useAuthStore().user?.id : undefined
  const queueForLater = async () => {
    const { useOfflineStore } = await import('@/stores/offline')
    await useOfflineStore().queue({
      id: idempotencyKey!,
      accountId,
      method: options.method || 'POST',
      endpoint,
      body: typeof options.body === 'string' ? options.body : undefined,
      label: offlineLabel!,
      createdAt: Date.now(),
    })
    return { queued: true } as T
  }

  if (offlineLabel && (!navigator.onLine || !serverReachable.value)) {
    return queueForLater()
  }

  const owner = savedReadsAccount()
  const savable = (options.method ?? 'GET') === 'GET' && isSavedEndpoint(endpoint)
  const savedCopy = async () => {
    const saved = savable ? await readSaved(owner, endpoint) : null
    if (saved) noteSavedData(saved.savedAt)
    return saved
  }
  // The server is known to be silent: the copy is shown at once, the session check tells when it is back
  if (savable && !serverReachable.value) {
    const saved = await savedCopy()
    if (saved) return saved.data as T
    options = { ...options, signal: AbortSignal.timeout(UNREACHABLE_TIMEOUT_MS) }
  }

  let res: Response
  try {
    res = await fetchWithSessionRefresh(`${BASE_URL}${endpoint}`, {
      ...options,
      credentials: options.credentials || 'include',
      headers: {
        ...getHeaders(options.body),
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
        ...(options.headers || {}),
      },
    })
  } catch (err) {
    // Network failure: mutations flagged for offline use are kept and replayed later
    if (offlineLabel && err instanceof TypeError) {
      reportUnreachable()
      return queueForLater()
    }
    const failure = asNetworkError(err)
    if (!(failure instanceof NetworkError)) throw failure
    reportUnreachable()
    const saved = await savedCopy()
    if (saved) return saved.data as T
    throw failure
  }

  const json = (res.headers.get('content-type') || '').includes('application/json')
  if (GATEWAY_FAILURES.includes(res.status) && !json) {
    reportUnreachable()
    if (offlineLabel) return queueForLater()
    const saved = await savedCopy()
    if (saved) return saved.data as T
    throw new NetworkError()
  }
  reportReached()

  // A failed refresh keeps the existing redirect for ordinary API requests. The session check is only a question
  // ("signed in?"): its caller routes the visitor, and a full-page redirect would discard the page that is
  // waiting for the sign-in before the router can remember it.
  if (res.status === 401 && endpoint !== SESSION_CHECK && !isPublicAuthRequest(`${BASE_URL}${endpoint}`)) {
    if (!['/login', '/register', '/onboarding'].includes(window.location.pathname)) {
      window.location.href = '/login'
    }
  }

  // A deletion answered with no content (204) succeeded and has no body to read
  if (res.status === 204) return undefined as T

  let data: any
  if (json) {
    data = await res.json()
  } else {
    throw new Error(
      res.ok
        ? t('shell.api.invalidResponse')
        : t('shell.api.notReady', { status: res.status })
    )
  }

  if (!res.ok) {
    const message = apiErrorMessage(data, t('shell.api.requestFailed', { status: res.status }))
    if (res.status === 401) throw new SignedOutError(message)
    if (res.status === 409 && data?.code === 'request.stale') throw new StaleWriteError(message)
    throw new Error(message)
  }

  if (savable) void saveRead(owner, endpoint, data)
  return data as T
}

// Fetches a generated file, taking its name from Content-Disposition; the server's error message is kept when it sends one.
export async function fetchDownload(path: string, fallbackName: string): Promise<{ blob: Blob; filename: string }> {
  const res = await fetchWithSessionRefresh(`${BASE_URL}${path}`, { credentials: 'include' })
  if (!res.ok) {
    let errorMsg = t('import.exportFailed')
    try {
      const errorData = await res.json()
      if (errorData && errorData.error) errorMsg = errorData.error
    } catch {
      // Non-JSON response
    }
    throw new Error(errorMsg)
  }
  const match = (res.headers.get('content-disposition') || '').match(/filename="?([^";]+)"?/)
  return { blob: await res.blob(), filename: match?.[1] || fallbackName }
}
