import { t } from '@/i18n'
import { formatAmount } from '@/currency'
import { formatDistance } from '@/units'
import { formatQuantity } from '@/utils/numbers'
// AutoLedger API Service
import { newIdempotencyKey } from '@/services/offlineQueue'
import { apiErrorMessage, asNetworkError, StaleWriteError } from '@/services/apiError'
import { csvImportForm, type CSVExecuteResult, type CSVImportBatch, type CSVImportOptions, type CSVImportProfile, type CSVPreviewResult } from '@/services/csvImport'
import { fetchWithSessionRefresh, isPublicAuthRequest } from '@/services/sessionFetch'

const BASE_URL = '/api'
const SESSION_CHECK = '/auth/me'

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

export interface QueuedResult {
  queued: true
}

export interface AuthConfig {
  registration_enabled: boolean
  needs_onboarding: boolean
  user_count: number
  oidc_enabled: boolean
  oidc_provider_name: string
  demo?: boolean
  demo_email?: string
  demo_password?: string
}

export interface ExpenseDocumentHeader {
  id: string
  vehicle_id: string
  filename: string
  mime_type: string
  file_size: number
  description?: string | null
  linked_expenses_count: number
  created_at: string
}

async function request<T>(endpoint: string, options: RequestInit = {}, offlineLabel?: string): Promise<T> {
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

  if (offlineLabel && !navigator.onLine) {
    return queueForLater()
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
      return queueForLater()
    }
    throw asNetworkError(err)
  }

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
  const contentType = res.headers.get('content-type') || ''
  if (contentType.includes('application/json')) {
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
    if (res.status === 409 && data?.code === 'request.stale') throw new StaleWriteError(message)
    throw new Error(message)
  }

  return data as T
}

// Fetches a generated file, taking its name from Content-Disposition; the server's error message is kept when it sends one.
async function fetchDownload(path: string, fallbackName: string): Promise<{ blob: Blob; filename: string }> {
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

export const api = {
  // Auth
  login: (credentials: any) => request<any>('/auth/login', { method: 'POST', body: JSON.stringify(credentials) }),
  register: (payload: any) => request<any>('/auth/register', { method: 'POST', body: JSON.stringify(payload) }),
  refresh: () => request<any>('/auth/refresh', { method: 'POST' }),
  logout: () => request<any>('/auth/logout', { method: 'POST' }),
  getMe: () => request<any>(SESSION_CHECK),
  getSessions: () => request<any[]>('/auth/sessions'),
  revokeSession: (id: string) => request<any>(`/auth/sessions/${id}`, { method: 'DELETE' }),
  logoutAll: () => request<any>('/auth/logout-all', { method: 'POST' }),
  changePassword: (data: { current_password: string; new_password: string }) =>
    request<any>('/auth/password', { method: 'POST', body: JSON.stringify(data) }),
  updateLanguage: (language: string) => request<any>('/auth/language', { method: 'PUT', body: JSON.stringify({ language }) }),
  updateVolumeUnit: (volume_unit: string) => request<any>('/auth/volume-unit', { method: 'PUT', body: JSON.stringify({ volume_unit }) }),
  updateDistanceUnit: (distance_unit: string) => request<any>('/auth/distance-unit', { method: 'PUT', body: JSON.stringify({ distance_unit }) }),
  getAuthConfig: () => request<AuthConfig>('/auth/config'),

  // Vehicles
  getVehicles: () => request<any[]>('/vehicles'),
  createVehicle: (data: any) => request<any>('/vehicles', { method: 'POST', body: JSON.stringify(data) }),
  updateVehicle: (id: string, data: any) => request<any>(`/vehicles/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteVehicle: (id: string) => request<any>(`/vehicles/${id}`, { method: 'DELETE' }),
  testTeslaMate: (id: string) => request<any>(`/vehicles/${id}/teslamate/test`, { method: 'POST' }),
  testTeslaMateRaw: (payload: any) =>
    request<any>('/vehicles/test-connection', { method: 'POST', body: JSON.stringify(payload) }),
  syncVehicle: (id: string) => request<any>(`/vehicles/${id}/sync`, { method: 'POST' }),
  getDataSources: (id: string) => request<{ teslamate_configured: boolean; activity: any[] }>(`/vehicles/${id}/data-sources`),
  getSyncStatus: (id: string) => request<any>(`/vehicles/${id}/sync`),
  getOwnership: (id: string) => request<any>(`/vehicles/${id}/ownership`),
  saveOwnership: (id: string, data: any) =>
    request<any>(`/vehicles/${id}/ownership`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteOwnership: (id: string) => request<any>(`/vehicles/${id}/ownership`, { method: 'DELETE' }),
  updateEstimatedEnergy: (id: string, data: { estimated_kwh_100km?: number | null; estimated_price_per_kwh?: number | null }) =>
    request<any>(`/vehicles/${id}/estimated-energy`, { method: 'PUT', body: JSON.stringify(data) }),
  getOdometerAt: (vehicleId: string, date: string) =>
    request<{ odometer: number; source: string }>(`/vehicles/${vehicleId}/odometer-at?date=${encodeURIComponent(date)}`),
  getOdometerEstimate: (vehicleId: string, date: string) =>
    request<{ odometer: number | null; source: string }>(`/vehicles/${vehicleId}/odometer-estimate?date=${encodeURIComponent(date)}`),
  getDataQuality: (vehicleId: string) => request<any>(`/vehicles/${vehicleId}/data-quality`),
  getDataAlerts: (vehicleId: string) => request<{ alerts: any[] }>(`/vehicles/${vehicleId}/data-alerts`),

  // Vehicle Members
  getVehicleMembers: (vehicleId: string) => request<any[]>(`/vehicles/${vehicleId}/members`),
  addVehicleMember: (vehicleId: string, payload: { email: string; role: string; person_id?: string }) =>
    request<any>(`/vehicles/${vehicleId}/members`, { method: 'POST', body: JSON.stringify(payload) }),
  updateVehicleMemberRole: (vehicleId: string, memberId: string, payload: { role: string }) =>
    request<any>(`/vehicles/${vehicleId}/members/${memberId}`, { method: 'PUT', body: JSON.stringify(payload) }),
  removeVehicleMember: (vehicleId: string, memberId: string) =>
    request<any>(`/vehicles/${vehicleId}/members/${memberId}`, { method: 'DELETE' }),

  // People of a vehicle (drivers, with or without an account)
  getVehiclePeople: (vehicleId: string) => request<VehiclePerson[]>(`/vehicles/${vehicleId}/people`),
  createVehiclePerson: (vehicleId: string, name: string) =>
    request<VehiclePerson>(`/vehicles/${vehicleId}/people`, { method: 'POST', body: JSON.stringify({ name }) }),
  renameVehiclePerson: (vehicleId: string, personId: string, name: string) =>
    request<VehiclePerson>(`/vehicles/${vehicleId}/people/${personId}`, { method: 'PUT', body: JSON.stringify({ name }) }),
  linkVehiclePerson: (vehicleId: string, personId: string, userId: string) =>
    request<VehiclePerson>(`/vehicles/${vehicleId}/people/${personId}/link`, { method: 'PUT', body: JSON.stringify({ user_id: userId }) }),
  setDefaultVehiclePerson: (vehicleId: string, personId: string) =>
    request<any>(`/vehicles/${vehicleId}/people/${personId}/default`, { method: 'PUT' }),
  deleteVehiclePerson: (vehicleId: string, personId: string) =>
    request<any>(`/vehicles/${vehicleId}/people/${personId}`, { method: 'DELETE' }),

  // Fuel fill-ups (combustion vehicles); the list comes with consumption figures per segment and global stats
  getFuelLogs: (vehicleId: string) => request<any>(`/vehicles/${vehicleId}/fuel-logs`),
  // A fill-up is always in the vehicle's own currency, which the payload does not carry
  createFuelLog: (vehicleId: string, data: any, currency: string) =>
    request<any>(`/vehicles/${vehicleId}/fuel-logs`, { method: 'POST', body: JSON.stringify(data) }, t('shell.api.fillUp', { amount: formatAmount(Number(data.amount), currency) })),
  updateFuelLog: (vehicleId: string, fuelLogId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/fuel-logs/${fuelLogId}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteFuelLog: (vehicleId: string, fuelLogId: string) =>
    request<any>(`/vehicles/${vehicleId}/fuel-logs/${fuelLogId}`, { method: 'DELETE' }),

  // Odometer Checkpoints
  getOdometerCheckpoints: (vehicleId: string) => request<any[]>(`/vehicles/${vehicleId}/odometer-checkpoints`),
  createOdometerCheckpoint: (vehicleId: string, data: any) =>
    request<any>(
      `/vehicles/${vehicleId}/odometer-checkpoints`,
      { method: 'POST', body: JSON.stringify(data) },
      t('shell.api.odometerReading', { distance: formatDistance(Number(data.odometer)) }),
    ),
  updateOdometerCheckpoint: (vehicleId: string, checkpointId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/odometer-checkpoints/${checkpointId}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteOdometerCheckpoint: (vehicleId: string, checkpointId: string) =>
    request<any>(`/vehicles/${vehicleId}/odometer-checkpoints/${checkpointId}`, { method: 'DELETE' }),

  // Drives
  getAddressBackfill: (vehicleId: string) =>
    request<{ geocoding_enabled: boolean; pending: number; running: boolean }>(`/vehicles/${vehicleId}/drives/address-backfill`),
  resolveDriveAddresses: (vehicleId: string) =>
    request<{ queued: number }>(`/vehicles/${vehicleId}/drives/resolve-addresses`, { method: 'POST' }),
  getDrives: (
    vehicleId: string,
    params?: {
      tag?: string
      page?: number
      limit?: number
      unqualified?: boolean
      hasToll?: boolean
      tollSource?: string
      carpool?: 'yes' | 'no' | ''
      tripGroupId?: string
      driveId?: string
      from?: string
      to?: string
      q?: string
    }
  ) => {
    const q = new URLSearchParams()
    if (params?.tag) q.set('tag', params.tag)
    if (params?.tripGroupId) q.set('trip_group_id', params.tripGroupId)
    if (params?.driveId) q.set('drive_id', params.driveId)
    if (params?.unqualified) q.set('unqualified', 'true')
    if (params?.hasToll) q.set('has_toll', 'true')
    if (params?.tollSource) q.set('toll_source', params.tollSource)
    if (params?.carpool) q.set('carpool', params.carpool)
    if (params?.page) q.set('page', params.page.toString())
    if (params?.limit) q.set('limit', params.limit.toString())
    if (params?.from) q.set('from', params.from)
    if (params?.to) q.set('to', params.to)
    if (params?.q) q.set('q', params.q)
    return request<any>(`/vehicles/${vehicleId}/drives?${q.toString()}`)
  },
  createDrive: (vehicleId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/drives`, { method: 'POST', body: JSON.stringify(data) }),
  updateDrive: (vehicleId: string, driveId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/drives/${driveId}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteDrive: (vehicleId: string, driveId: string) =>
    request<void>(`/vehicles/${vehicleId}/drives/${driveId}`, { method: 'DELETE' }),
  updateDriveDriver: (vehicleId: string, driveId: string, driverId: string | null) =>
    request<{ success: boolean }>(`/vehicles/${vehicleId}/drives/${driveId}/driver`, {
      method: 'PUT',
      body: JSON.stringify({ driver_id: driverId }),
    }),
  updateDrivesDriver: (vehicleId: string, driveIds: string[], driverId: string | null) =>
    request<{ success: boolean; updated: number }>(`/vehicles/${vehicleId}/drives/driver`, {
      method: 'PUT',
      body: JSON.stringify({ drive_ids: driveIds, driver_id: driverId }),
    }),
  previewCSVImport: (vehicleId: string, file: File, opts: CSVImportOptions) =>
    request<CSVPreviewResult>(`/vehicles/${vehicleId}/import/preview`, { method: 'POST', body: csvImportForm(file, opts) }),
  executeCSVImport: (vehicleId: string, file: File, opts: CSVImportOptions) =>
    request<CSVExecuteResult>(`/vehicles/${vehicleId}/import/execute`, { method: 'POST', body: csvImportForm(file, opts) }),
  listImportBatches: (vehicleId: string) => request<CSVImportBatch[]>(`/vehicles/${vehicleId}/import/batches`),
  undoImportBatch: (vehicleId: string, batchId: string) =>
    request<{ removed: number }>(`/vehicles/${vehicleId}/import/batches/${batchId}`, { method: 'DELETE' }),
  listImportProfiles: () => request<CSVImportProfile[]>('/import-profiles'),
  saveImportProfile: (profile: Omit<CSVImportProfile, 'id'>) =>
    request<CSVImportProfile>('/import-profiles', { method: 'POST', body: JSON.stringify(profile) }),
  deleteImportProfile: (id: string) => request<void>(`/import-profiles/${id}`, { method: 'DELETE' }),
  updateDriveTags: (vehicleId: string, driveId: string, tags: string[]) =>
    request<any>(`/vehicles/${vehicleId}/drives/${driveId}/tags`, { method: 'PATCH', body: JSON.stringify({ tags }) }),
  setChargeCostReview: (vehicleId: string, chargeId: string, reviewed: boolean) =>
    request<any>(
      `/vehicles/${vehicleId}/charges/${chargeId}/cost-review`,
      { method: 'PATCH', body: JSON.stringify({ reviewed }) },
      reviewed ? t('shell.api.chargeCostConfirmed') : undefined
    ),
  setDriveTollReview: (vehicleId: string, driveId: string, reviewed: boolean) =>
    request<any>(
      `/vehicles/${vehicleId}/drives/${driveId}/toll-review`,
      { method: 'PATCH', body: JSON.stringify({ reviewed }) },
      t('shell.api.driveNoToll')
    ),
  getTollDetection: (vehicleId: string, driveId: string) =>
    request<any>(`/vehicles/${vehicleId}/drives/${driveId}/toll-detection`),
  applyTollEstimate: (vehicleId: string, driveId: string) =>
    request<any>(`/vehicles/${vehicleId}/drives/${driveId}/apply-toll-estimate`, { method: 'POST' }),
  applyTollEstimatesBulk: (vehicleId: string, driveIds: string[]) =>
    request<any>(`/vehicles/${vehicleId}/drives/apply-toll-estimates`, { method: 'POST', body: JSON.stringify({ drive_ids: driveIds }) }),
  detectTolls: (vehicleId: string, driveId: string) =>
    request<any>(`/vehicles/${vehicleId}/drives/${driveId}/detect-tolls`, { method: 'POST' }),
  createTripGroup: (vehicleId: string, payload: { name: string; notes?: string; drive_ids: string[] }) =>
    request<any>(`/vehicles/${vehicleId}/trip-groups`, { method: 'POST', body: JSON.stringify(payload) }),
  getTripGroups: (vehicleId: string) => request<any[]>(`/vehicles/${vehicleId}/trip-groups`),
  getTripSuggestions: (vehicleId: string) => request<any[]>(`/vehicles/${vehicleId}/trip-suggestions`),
  dismissTripSuggestion: (vehicleId: string, driveIds: string[]) =>
    request<any>(
      `/vehicles/${vehicleId}/trip-suggestions/dismiss`,
      { method: 'POST', body: JSON.stringify({ drive_ids: driveIds }) },
      t('shell.api.tripSuggestionDismiss')
    ),
  updateTripGroup: (vehicleId: string, groupId: string, payload: { name: string; notes?: string | null; drive_ids?: string[]; expected_version?: number }) =>
    request<any>(`/vehicles/${vehicleId}/trip-groups/${groupId}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteTripGroup: (vehicleId: string, groupId: string, deleteExpenses = false) =>
    request<any>(`/vehicles/${vehicleId}/trip-groups/${groupId}?delete_expenses=${deleteExpenses}`, { method: 'DELETE' }),

  // Tires
  getTires: (vehicleId: string) => request<any[]>(`/vehicles/${vehicleId}/tires`),
  createTire: (vehicleId: string, data: any) => request<any>(`/vehicles/${vehicleId}/tires`, { method: 'POST', body: JSON.stringify(data) }),
  batchCreateTires: (vehicleId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/tires/batch`, { method: 'POST', body: JSON.stringify(data) }),
  updateTire: (vehicleId: string, tireId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/tires/${tireId}`, { method: 'PUT', body: JSON.stringify(data) }),
  quickRotateTires: (vehicleId: string, data: { mode: string; odometer: number; swap_with_pack_tire_ids?: string[] }) =>
    request<any>(`/vehicles/${vehicleId}/tires/quick-rotate`, { method: 'POST', body: JSON.stringify(data) }),
  getTireHistory: (vehicleId: string, tireId: string) =>
    request<any>(`/vehicles/${vehicleId}/tires/${tireId}/history`),
  createTireSession: (vehicleId: string, tireId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/tires/${tireId}/sessions`, { method: 'POST', body: JSON.stringify(data) }),
  updateTireSession: (vehicleId: string, tireId: string, sessionId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/tires/${tireId}/sessions/${sessionId}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteTireSession: (vehicleId: string, tireId: string, sessionId: string) =>
    request<any>(`/vehicles/${vehicleId}/tires/${tireId}/sessions/${sessionId}`, { method: 'DELETE' }),
  batchUpdateTires: (vehicleId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/tires/batch`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteTire: (vehicleId: string, tireId: string) =>
    request<any>(`/vehicles/${vehicleId}/tires/${tireId}`, { method: 'DELETE' }),
  disposeTire: (vehicleId: string, tireId: string, data: { date: string; odometer?: number | null }) =>
    request<any>(`/vehicles/${vehicleId}/tires/${tireId}/dispose`, { method: 'POST', body: JSON.stringify(data) }),
  batchDisposeTires: (vehicleId: string, data: { tire_ids: string[]; date: string; odometer?: number | null }) =>
    request<any>(`/vehicles/${vehicleId}/tires/batch-dispose`, { method: 'POST', body: JSON.stringify(data) }),
  copyTireHistory: (vehicleId: string, tireId: string, data: { target_tire_ids: string[]; copy_sessions?: boolean; copy_logs?: boolean; adapt_position?: boolean }) =>
    request<any>(`/vehicles/${vehicleId}/tires/${tireId}/copy-history`, { method: 'POST', body: JSON.stringify(data) }),
  updateTireLog: (vehicleId: string, tireId: string, logId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/tires/${tireId}/logs/${logId}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteTireLog: (vehicleId: string, tireId: string, logId: string) =>
    request<any>(`/vehicles/${vehicleId}/tires/${tireId}/logs/${logId}`, { method: 'DELETE' }),
  addTireLog: (vehicleId: string, tireId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/tires/${tireId}/logs`, { method: 'POST', body: JSON.stringify(data) }),
  rotateTires: (vehicleId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/tire-rotations`, { method: 'POST', body: JSON.stringify(data) }),

  // Expenses & Charges
  getDriveExpenses: (vehicleId: string) => request<any[]>(`/vehicles/${vehicleId}/expenses`),
  createDriveExpense: (vehicleId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/expenses`, { method: 'POST', body: JSON.stringify(data) }, t('shell.api.toll', { amount: formatAmount(Number(data.amount), data.currency ?? '') })),
  updateDriveExpense: (vehicleId: string, expenseId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/expenses/${expenseId}`, { method: 'PUT', body: JSON.stringify(data) }, t('shell.api.tollEdit')),
  getDriveExpense: (vehicleId: string, expenseId: string) => request<any>(`/vehicles/${vehicleId}/expenses/${expenseId}`),
  deleteDriveExpense: (vehicleId: string, expenseId: string) =>
    request<void>(`/vehicles/${vehicleId}/expenses/${expenseId}`, { method: 'DELETE' }),
  getMaintenance: (vehicleId: string) => request<any[]>(`/vehicles/${vehicleId}/maintenance`),
  createMaintenance: (vehicleId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/maintenance`, { method: 'POST', body: JSON.stringify(data) }, t('shell.api.expense', { description: data.description })),
  updateMaintenance: (vehicleId: string, maintenanceId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/maintenance/${maintenanceId}`, { method: 'PUT', body: JSON.stringify(data) }),
  getMaintenanceExpense: (vehicleId: string, maintenanceId: string) => request<any>(`/vehicles/${vehicleId}/maintenance/${maintenanceId}`),
  deleteMaintenance: (vehicleId: string, maintenanceId: string) =>
    request<void>(`/vehicles/${vehicleId}/maintenance/${maintenanceId}`, { method: 'DELETE' }),
  getCharges: (vehicleId: string, params: { page?: number; limit?: number; missingCost?: boolean } = {}) => {
    const q = new URLSearchParams({ page: String(params.page || 1), limit: String(params.limit || 50) })
    if (params.missingCost) q.set('missing_cost', 'true')
    return request<any>(`/vehicles/${vehicleId}/charges?${q.toString()}`)
  },
  createCharge: (vehicleId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/charges`, { method: 'POST', body: JSON.stringify(data) }, t('shell.api.charge', { kwh: formatQuantity(Number(data.kwh_added)) })),
  updateCharge: (vehicleId: string, chargeId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/charges/${chargeId}`, { method: 'PUT', body: JSON.stringify(data) }, t('shell.api.chargeCost')),
  getCharge: (vehicleId: string, chargeId: string) => request<any>(`/vehicles/${vehicleId}/charges/${chargeId}`),
  deleteCharge: (vehicleId: string, chargeId: string) =>
    request<any>(`/vehicles/${vehicleId}/charges/${chargeId}`, { method: 'DELETE' }),
  getChargingPlaceStats: (vehicleId: string, period: { months: number } | { from: string; to: string }) => {
    const q = new URLSearchParams('months' in period ? { months: String(period.months) } : { from: period.from, to: period.to })
    return request<any>(`/vehicles/${vehicleId}/charging-place-stats?${q.toString()}`)
  },
  getCostHistory: (vehicleId: string, kind: 'tolls' | 'service' | 'fixed') =>
    request<{ kind: string; current_month: string; months: { month: string; amount: number }[] }>(`/vehicles/${vehicleId}/cost-history?kind=${kind}`),
  getCostEntries: (vehicleId: string, params: { from?: string; to?: string; categories?: string[]; limit?: number; offset?: number } = {}) => {
    const q = new URLSearchParams()
    if (params.from) q.set('from', params.from)
    if (params.to) q.set('to', params.to)
    if (params.categories?.length) q.set('category', params.categories.join(','))
    if (params.limit) q.set('limit', String(params.limit))
    if (params.offset) q.set('offset', String(params.offset))
    return request<CostEntriesResponse>(`/vehicles/${vehicleId}/cost-entries?${q.toString()}`)
  },
  getTollInvoices: (vehicleId: string, months = 12) => request<TollInvoiceList>(`/vehicles/${vehicleId}/toll-invoices?months=${months}`),
  saveTollInvoice: (vehicleId: string, month: string, data: { total: number; note: string | null; expected_version?: number }) =>
    request<TollInvoice>(`/vehicles/${vehicleId}/toll-invoices/${month}`, { method: 'PUT', body: JSON.stringify(data) }, t('shell.api.tollInvoice')),
  deleteTollInvoice: (vehicleId: string, month: string, expectedVersion?: number) =>
    request<void>(`/vehicles/${vehicleId}/toll-invoices/${month}${expectedVersion === undefined ? '' : `?expected_version=${expectedVersion}`}`, { method: 'DELETE' }),
  getChargingPlaces: (vehicleId: string) => request<any>(`/vehicles/${vehicleId}/charging-places`),
  createChargingPlace: (vehicleId: string, data: { name: string; category: string }) =>
    request<any>(`/vehicles/${vehicleId}/charging-places`, { method: 'POST', body: JSON.stringify(data) }),
  updateChargingPlace: (vehicleId: string, placeId: string, data: { name: string; category: string }) =>
    request<any>(`/vehicles/${vehicleId}/charging-places/${placeId}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteChargingPlace: (vehicleId: string, placeId: string) =>
    request<any>(`/vehicles/${vehicleId}/charging-places/${placeId}`, { method: 'DELETE' }),
  setChargingPlaceAlias: (vehicleId: string, text: string, placeId: string | null) =>
    request<any>(`/vehicles/${vehicleId}/charging-places/aliases`, { method: 'PUT', body: JSON.stringify({ text, place_id: placeId }) }),

  getDriveExpensesForDrive: (vehicleId: string, driveId: string) =>
    request<any[]>(`/vehicles/${vehicleId}/drives/${driveId}/expenses`),

  // TCO Analytics
  getTCO: (vehicleId: string) => request<any>(`/vehicles/${vehicleId}/tco`),
  getMonthlyContributions: (vehicleId: string, month: string, category: string) =>
    request<any>(`/vehicles/${vehicleId}/tco/months/${month}/contributions?category=${encodeURIComponent(category)}`),
  // The electric share of a hybrid: the suggestion computed from the history and what the owner accepted
  getHybridShare: (vehicleId: string) => request<any>(`/vehicles/${vehicleId}/hybrid-share`),
  saveHybridShare: (vehicleId: string, data: { accept_suggestion?: boolean; electric_share?: number | null; fuel_l_100km?: number | null; battery_usable_kwh?: number | null }) =>
    request<any>(`/vehicles/${vehicleId}/hybrid-share`, { method: 'PUT', body: JSON.stringify(data) }),
  getBatteryHealth: (vehicleId: string) => request<any>(`/vehicles/${vehicleId}/battery-health`),
  saveBatteryReading: (vehicleId: string, data: { date: string; health_percent?: number; current_capacity_kwh?: number; max_capacity_kwh?: number }) =>
    request<any>(`/vehicles/${vehicleId}/battery-health`, { method: 'POST', body: JSON.stringify(data) }),
  deleteBatteryReading: (vehicleId: string, date: string) => request<void>(`/vehicles/${vehicleId}/battery-health/${date}`, { method: 'DELETE' }),
  getResidualValue: (vehicleId: string, opts: { expected_km?: number; km_share?: number; health_weight?: number }) => {
    const q = new URLSearchParams()
    for (const [k, v] of Object.entries(opts)) if (v !== undefined && !Number.isNaN(v)) q.set(k, String(v))
    return request<any>(`/vehicles/${vehicleId}/residual-value?${q}`)
  },
  getEnergyStats: (vehicleId: string) => request<any>(`/vehicles/${vehicleId}/energy-stats`),

  // EV vs ICE cost comparison (informational)
  getComparisonScenarios: () => request<any[]>('/comparison-scenarios'),
  createComparisonScenario: (data: any) =>
    request<any>('/comparison-scenarios', { method: 'POST', body: JSON.stringify(data) }),
  updateComparisonScenario: (scenarioId: string, data: any) =>
    request<any>(`/comparison-scenarios/${scenarioId}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteComparisonScenario: (scenarioId: string) =>
    request<any>(`/comparison-scenarios/${scenarioId}`, { method: 'DELETE' }),
  previewComparison: (data: any) =>
    request<any>('/comparison-scenarios/preview', { method: 'POST', body: JSON.stringify(data) }),
  getComparisonResult: (scenarioId: string) => request<any>(`/comparison-scenarios/${scenarioId}/result`),
  getComparisonPriceHistory: (vehicleId: string, fuelType: string) =>
    request<import('@/utils/energyPriceWarning').ComparisonPriceHistory>(`/comparison-scenarios/price-history?${new URLSearchParams({ vehicle_id: vehicleId, fuel_type: fuelType })}`),
  getComparisonDefaults: (vehicleId?: string, currency?: string) => {
    const params = new URLSearchParams()
    if (vehicleId) params.set('vehicle_id', vehicleId)
    if (currency) params.set('currency', currency)
    const query = params.toString()
    return request<any>(`/comparison-scenarios/defaults${query ? `?${query}` : ''}`)
  },

  // Carpooling
  // One page of carpools, the latest first; `tripGroupId` keeps those of one journey. The totals are `getCarpoolSummary`.
  getCarpools: (vehicleId: string, params: { page?: number; limit?: number; tripGroupId?: string; from?: string; to?: string } = {}) => {
    const query = new URLSearchParams()
    if (params.from) query.set('from', params.from)
    if (params.to) query.set('to', params.to)
    if (params.page) query.set('page', String(params.page))
    if (params.limit) query.set('limit', String(params.limit))
    if (params.tripGroupId) query.set('trip_group_id', params.tripGroupId)
    const qs = query.toString()
    return request<{ trips: any[]; total: number; page: number; limit: number }>(`/vehicles/${vehicleId}/carpools${qs ? `?${qs}` : ''}`)
  },
  getCarpoolSummary: (vehicleId: string, range: { from?: string; to?: string } = {}) => {
    const query = new URLSearchParams()
    if (range.from) query.set('from', range.from)
    if (range.to) query.set('to', range.to)
    const qs = query.toString()
    return request<any>(`/vehicles/${vehicleId}/carpools/summary${qs ? `?${qs}` : ''}`)
  },
  getCarpool: (vehicleId: string, id: string) => request<any>(`/vehicles/${vehicleId}/carpools/${id}`),
  createCarpool: (vehicleId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/carpools`, { method: 'POST', body: JSON.stringify(data) }),
  updateCarpool: (vehicleId: string, id: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/carpools/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteCarpool: (vehicleId: string, id: string) =>
    request<any>(`/vehicles/${vehicleId}/carpools/${id}`, { method: 'DELETE' }),
  freezeCarpool: (vehicleId: string, id: string) => request<any>(`/vehicles/${vehicleId}/carpools/${id}/freeze`, { method: 'POST' }),
  unfreezeCarpool: (vehicleId: string, id: string) => request<any>(`/vehicles/${vehicleId}/carpools/${id}/unfreeze`, { method: 'POST' }),
  recalculateCarpools: (vehicleId: string, tripIds?: string[]) =>
    request<{ updated_count: number; trips: any[] }>(`/vehicles/${vehicleId}/carpools/recalculate`, {
      method: 'POST',
      body: JSON.stringify(tripIds && tripIds.length > 0 ? { trip_ids: tripIds } : {}),
    }),
  estimateCarpoolCosts: (vehicleId: string, params: { drive_id?: string; trip_group_id?: string; drive_ids?: string[]; distance_km?: number }) => {
    const q = new URLSearchParams()
    if (params.drive_id) q.set('drive_id', params.drive_id)
    if (params.trip_group_id) q.set('trip_group_id', params.trip_group_id)
    if (params.drive_ids && params.drive_ids.length > 0) q.set('drive_ids', params.drive_ids.join(','))
    if (params.distance_km !== undefined) q.set('distance_km', params.distance_km.toString())
    return request<any>(`/vehicles/${vehicleId}/carpools/estimate?${q.toString()}`)
  },

  // Documents & Invoices
  getDocuments: (vehicleId: string) =>
    request<ExpenseDocumentHeader[]>(`/vehicles/${vehicleId}/documents`),

  uploadDocument: async (vehicleId: string, file: File, description?: string): Promise<ExpenseDocumentHeader> => {
    const formData = new FormData()
    formData.append('file', file)
    if (description) {
      formData.append('description', description)
    }
    return request<ExpenseDocumentHeader>(`/vehicles/${vehicleId}/documents`, {
      method: 'POST',
      body: formData,
    })
  },

  deleteDocument: (vehicleId: string, docId: string) =>
    request<{ message: string }>(`/vehicles/${vehicleId}/documents/${docId}`, { method: 'DELETE' }),

  downloadDocumentBlob: async (vehicleId: string, docId: string): Promise<{ blob: Blob; filename: string }> => {
    const res = await fetchWithSessionRefresh(`${BASE_URL}/vehicles/${vehicleId}/documents/${docId}`, {
      credentials: 'include',
    })
    if (!res.ok) {
      let errorMsg = t('shell.api.documentLoadFailed')
      try {
        const errorData = await res.json()
        if (errorData && errorData.error) {
          errorMsg = errorData.error
        }
      } catch {
        // Non-JSON response
      }
      throw new Error(errorMsg)
    }
    const contentDisposition = res.headers.get('content-disposition') || ''
    let filename = 'document'
    const match = contentDisposition.match(/filename="?([^";]+)"?/)
    if (match && match[1]) {
      filename = match[1]
    }
    const blob = await res.blob()
    return { blob, filename }
  },

  downloadExport: (vehicleId: string, params: { type: string; format: string; from?: string; to?: string; tag?: string; rates?: string }): Promise<{ blob: Blob; filename: string }> => {
    const qs = new URLSearchParams({ type: params.type, format: params.format })
    if (params.from) qs.set('from', params.from)
    if (params.to) qs.set('to', params.to)
    if (params.tag) qs.set('tag', params.tag)
    if (params.rates) qs.set('rates', params.rates)
    return fetchDownload(`/vehicles/${vehicleId}/export?${qs}`, `export.${params.format}`)
  },

  downloadServiceBook: (vehicleId: string, params: { from?: string; to?: string; attachments?: boolean }): Promise<{ blob: Blob; filename: string }> => {
    const qs = new URLSearchParams()
    if (params.from) qs.set('from', params.from)
    if (params.to) qs.set('to', params.to)
    if (params.attachments) qs.set('attachments', '1')
    return fetchDownload(`/vehicles/${vehicleId}/service-book?${qs}`, 'service-book.pdf')
  },

  // Maintenance Reminders & Webhooks
  getReminders: (vehicleId: string) =>
    request<MaintenanceReminder[]>(`/vehicles/${vehicleId}/reminders`),
  createReminder: (vehicleId: string, data: any) =>
    request<MaintenanceReminder>(`/vehicles/${vehicleId}/reminders`, { method: 'POST', body: JSON.stringify(data) }, t('shell.api.reminderCreated')),
  updateReminder: (vehicleId: string, reminderId: string, data: any) =>
    request<MaintenanceReminder>(`/vehicles/${vehicleId}/reminders/${reminderId}`, { method: 'PUT', body: JSON.stringify(data) }, t('shell.api.reminderUpdated')),
  deleteReminder: (vehicleId: string, reminderId: string) =>
    request<{ success: boolean }>(`/vehicles/${vehicleId}/reminders/${reminderId}`, { method: 'DELETE' }, t('shell.api.reminderDeleted')),
  completeReminder: (vehicleId: string, reminderId: string, data: { completed_date: string; completed_odometer?: number; maintenance_id?: string }) =>
    request<MaintenanceReminder>(`/vehicles/${vehicleId}/reminders/${reminderId}/complete`, { method: 'POST', body: JSON.stringify(data) }, t('shell.api.maintenanceDone')),
  getReminderTemplates: () => request<{ templates: ReminderTemplate[] }>('/reminder-templates/'),
  createReminderTemplate: (data: { name: string; from_vehicle_id: string }) =>
    request<ReminderTemplate>('/reminder-templates/', { method: 'POST', body: JSON.stringify(data) }),
  deleteReminderTemplate: (id: string) =>
    request<{ success: boolean }>(`/reminder-templates/${id}`, { method: 'DELETE' }),
  applyReminderTemplate: (vehicleId: string, templateId: string) =>
    request<{ created: MaintenanceReminder[]; skipped: string[] }>(`/vehicles/${vehicleId}/reminders/apply-template`, {
      method: 'POST',
      body: JSON.stringify({ template_id: templateId }),
    }),
  getVehicleWebhook: (vehicleId: string) =>
    request<VehicleWebhook | null>(`/vehicles/${vehicleId}/webhook`),
  saveVehicleWebhook: (vehicleId: string, data: any) =>
    request<VehicleWebhook>(`/vehicles/${vehicleId}/webhook`, { method: 'PUT', body: JSON.stringify(data) }, t('shell.api.webhookSaved')),
  deleteVehicleWebhook: (vehicleId: string) =>
    request<{ success: boolean }>(`/vehicles/${vehicleId}/webhook`, { method: 'DELETE' }, t('shell.api.webhookDeleted')),
  testVehicleWebhook: (vehicleId: string, data: any) =>
    request<{ success: boolean; message: string }>(`/vehicles/${vehicleId}/webhook/test`, { method: 'POST', body: JSON.stringify(data) }, t('shell.api.webhookTest')),

  // API Tokens (Home Assistant & Automations)
  getAPITokens: () => request<{ tokens: APITokenInfo[] }>('/auth/tokens'),
  getAPITokenCalls: (tokenId: string) => request<{ calls: APITokenCall[] }>(`/auth/tokens/${tokenId}/calls`),
  createAPIToken: (data: { name: string; scope: APITokenScope; expires_at?: string | null }) =>
    request<APITokenCreatedResponse>('/auth/tokens', { method: 'POST', body: JSON.stringify(data) }),
  previewOAuthAuthorization: (params: OAuthAuthorizeParams) =>
    request<OAuthAuthorizePreview>(`/oauth/authorize?${new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => typeof e[1] === 'string'))}`),
  decideOAuthAuthorization: (params: OAuthAuthorizeParams, decision: 'approve' | 'deny', vehicleIds: string[] | null = null, allowWrite = false, allowRecord = false) =>
    request<{ redirect_url: string }>('/oauth/authorize', { method: 'POST', body: JSON.stringify({ ...params, decision, vehicle_ids: vehicleIds, allow_write: allowWrite, allow_record: allowRecord }) }),
  revokeAPIToken: (tokenId: string) =>
    request<{ success: boolean }>(`/auth/tokens/${tokenId}`, { method: 'DELETE' }),

  // Mileage allowance scales
  getMileageRates: () => request<{ rates: MileageRate[] }>('/mileage-rates/'),
  createMileageRate: (data: Omit<MileageRate, 'id'>) =>
    request<MileageRate>('/mileage-rates/', { method: 'POST', body: JSON.stringify(data) }),
  deleteMileageRate: (id: string) =>
    request<{ success: boolean }>(`/mileage-rates/${id}`, { method: 'DELETE' }),

  // Tariff Plans & Public Charging
  getTariffPlans: () => request<{ plans: TariffPlan[] }>('/tariffs/plans'),
  createTariffPlan: (data: Partial<TariffPlan>) =>
    request<TariffPlan>('/tariffs/plans', { method: 'POST', body: JSON.stringify(data) }),
  updateTariffPlan: (id: string, data: Partial<TariffPlan> & { expected_version?: number }) =>
    request<TariffPlan>(`/tariffs/plans/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteTariffPlan: (id: string) =>
    request<{ success: boolean }>(`/tariffs/plans/${id}`, { method: 'DELETE' }),
  calculateSessionCost: (data: { plan_id?: string; vehicle_id?: string; start_time: string; end_time: string; kwh: number }) =>
    request<{ cost: number; plan: string | null }>('/tariffs/calculate-session', { method: 'POST', body: JSON.stringify(data) }),

  getPublicPresets: () => request<{ presets: PublicChargingPreset[] }>('/tariffs/public-presets'),
  createPublicPreset: (data: Partial<PublicChargingPreset>) =>
    request<PublicChargingPreset>('/tariffs/public-presets', { method: 'POST', body: JSON.stringify(data) }),
  deletePublicPreset: (id: string) =>
    request<{ success: boolean }>(`/tariffs/public-presets/${id}`, { method: 'DELETE' }),
  calculatePublicCharge: (data: PublicChargingCalculationRequest) =>
    request<PublicChargingBreakdown>('/tariffs/calculate-public', { method: 'POST', body: JSON.stringify(data) }),

  // Pending Charges ("Recharges à qualifier")
  getPendingCharges: () => request<{ pending_charges: PendingCharge[] }>('/pending-charges'),
  assignPendingCharge: (id: string, data: AssignPendingChargeRequest) =>
    request<any>(`/pending-charges/${id}/assign`, { method: 'POST', body: JSON.stringify(data) }),
  deletePendingCharge: (id: string) =>
    request<{ success: boolean }>(`/pending-charges/${id}`, { method: 'DELETE' }),

  // Household Fleet Summary
  getFleetSummary: () => request<FleetSummaryResponse>('/fleet/summary'),
  setFleetBudget: (amount: number | null) => request<{ monthly_budget: number | null; budget_currency: string | null }>('/fleet/budget', { method: 'PUT', body: JSON.stringify({ amount }) }),
}

export interface MaintenanceReminder {
  id: string
  version: number
  vehicle_id: string
  title: string
  category: string
  interval_km?: number | null
  interval_months?: number | null
  scheduled_date?: string | null
  repeat_yearly?: boolean
  last_service_odometer?: number | null
  last_service_date?: string | null
  maintenance_id?: string | null
  maintenance?: { id: string; date: string; category: string; description: string; odometer?: number | null } | null
  lead_km: number
  lead_days: number
  webhook_enabled: boolean
  last_notified_at?: string | null
  last_notified_odometer?: number | null
  observed_interval_km?: number | null
  observed_interval_months?: number | null
  created_at: string
  updated_at: string
  status: 'OK' | 'DUE_SOON' | 'OVERDUE'
  remaining_km?: number | null
  remaining_days?: number | null
  due_odometer?: number | null
  due_date?: string | null
}

export interface ReminderTemplate {
  id: string
  name: string
  items: { title: string; category: string; interval_km: number | null; interval_months: number | null; lead_km: number; lead_days: number }[]
}

export interface VehicleWebhook {
  id: string
  vehicle_id: string
  url: string
  type: string
  enabled: boolean
  created_at: string
  updated_at: string
}

// API Tokens
/** What a token may do: push events and read the Home Assistant views, only read, or both ways for Home Assistant (push, and read the figures). */
export type APITokenScope = 'ingest' | 'read' | 'homeassistant'

/** What an assistant sends the user to the consent page with (RFC 6749 §4.1.1 and PKCE). */
export interface OAuthAuthorizeParams {
  client_id: string
  redirect_uri: string
  response_type: string
  code_challenge: string
  code_challenge_method: string
  scope?: string
  state?: string
  resource?: string
}

export interface OAuthAuthorizePreview {
  client_name: string
  /** Where the approval sends the user back: a host, or the scheme of an application. */
  redirect_host: string
  scope: string
  /** The vehicles the user can limit the access to. */
  vehicles: { id: string; name: string; role: string }[]
}

export interface APITokenInfo {
  id: string
  name: string
  token_prefix: string
  /** An assistant's grant can also be 'write'; a token created from the account page is 'ingest', 'read' or 'homeassistant'. */
  scope: APITokenScope | 'write'
  /** True for a grant an assistant obtained by OAuth; expires_at is then when it lapses unless renewed. */
  oauth: boolean
  /** The only vehicles the token can read; null is every vehicle of the account. */
  vehicle_ids: string[] | null
  last_used_at: string | null
  expires_at: string | null
  created_at: string
}

/** One call an assistant made with an access. What was asked and answered is not kept. */
export interface APITokenCall {
  at: string
  tool: string
  /** Set when the call named a vehicle by id. */
  vehicle_id: string | null
  outcome: 'ok' | 'error'
  duration_ms: number
}

export interface APITokenCreatedResponse {
  token: string
  info: APITokenInfo
}

// Tariffs & Public Charging
export interface TimeWindow {
  start_time: string
  end_time: string
  days_of_week?: number[]
}

export interface TariffBand {
  name: string
  rate_cents: number
}

export interface TariffRule {
  days?: number[] | null
  start: string
  end: string
  band: string
}

export interface MileageRate {
  id: string
  label: string
  year: number
  from_km: number
  to_km: number | null
  rate_per_km: number
}

export interface TariffPlan {
  id: string
  version: number
  user_id: string
  name: string
  plan_type: 'FLAT' | 'TIME_OF_USE' | 'BANDS'
  currency: string
  bands?: TariffBand[] | null
  rules?: TariffRule[] | null
  default_band?: string | null
  standing_charge_cents?: number | null
  valid_from?: string | null
  valid_to?: string | null
  flat_rate_cents?: number | null
  peak_rate_cents?: number | null
  offpeak_rate_cents?: number | null
  time_windows?: TimeWindow[] | null
  is_default: boolean
  created_at: string
  updated_at: string
}

// Public charging amounts are currency units on the wire, like other money fields in the API.
export interface PublicChargingRates {
  connection_fee: number
  price_per_kwh: number
  price_per_minute: number
  idle_fee_per_minute: number
  idle_grace_minutes: number
}

export interface PublicChargingPreset extends PublicChargingRates {
  id: string
  user_id: string
  name: string
  currency: string
  created_at: string
}

export interface PublicChargingCalculationRequest extends PublicChargingRates {
  kwh: number
  charging_minutes: number
  total_plugged_minutes: number
}

export interface PublicChargingBreakdown {
  connection_cost: number
  energy_cost: number
  duration_cost: number
  idle_minutes: number
  idle_cost: number
  total_cost: number
}

// Pending Charges ("Recharges à qualifier")
export interface PendingCharge {
  id: string
  user_id: string
  source: string
  charger_name?: string | null
  start_time: string
  end_time: string
  energy_kwh: number
  location: string
  raw_data?: Record<string, any> | null
  created_at: string
}

export interface AssignPendingChargeRequest {
  vehicle_id: string
  driver_id?: string | null
}

// Household Fleet Dashboard
export interface FleetMonthlyCost {
  month: string
  total_cost: number
  energy_cost: number
  other_cost: number
  distance_km: number
  by_vehicle: Record<string, number>
}

export interface VehicleFleetMetric {
  vehicle_id: string
  name: string
  make: string
  model: string
  currency: string
  current_odometer: number
  month_distance_km: number
  month_cost: number
  /** `null` when unknown; 0 is a known cost (free charging). */
  energy_cost_per_100km: number | null
  powertrain: string
  /** `null` while the vehicle has no distance to divide by. */
  running_cost_per_km: number | null
  full_cost_per_km: number | null
  kwh_per_100km: number | null
  liters_per_100km: number | null
  annual_cost: number | null
  completeness_pct: number
  comparable: boolean
  /** False when the vehicle was bought but its depreciation is not entered: shown, not ranked. */
  depreciation_known: boolean
}

export interface VehiclePerson {
  id: string
  vehicle_id: string
  name: string
  user_id: string | null
  user_email: string | null
  is_default: boolean
}

export interface MemberKmShare {
  person_id: string
  display_name: string
  distance_km: number
  percentage: number
}

export interface FleetCurrencyTotal {
  currency: string
  vehicle_count: number
  current_month_cost: number
}

export interface FleetSummaryResponse {
  total_vehicles: number
  /** Currency of the budget and of the figures below: vehicles in another currency are only in `totals`. */
  currency: string
  /** Cost of the month in progress, one line per currency. */
  totals: FleetCurrencyTotal[]
  /** Month in progress (YYYY-MM) in the reporting timezone. */
  current_month: string
  current_month_cost: number
  monthly_budget: number | null
  /** Currency the budget was set in; null without a budget. */
  budget_currency: string | null
  current_month_distance_km: number
  current_month_energy_kwh: number
  monthly_costs: FleetMonthlyCost[]
  vehicles: VehicleFleetMetric[]
  member_km_shares: MemberKmShare[]
}

/** An amount as the read API writes it: a decimal string and its currency. */
export interface ApiAmount {
  amount: string
  currency: string
}

/** One line of the cost ledger, with the record it comes from. */
export interface CostEntryLine {
  date: string
  /** Lower case ledger category: energy, toll, parking, travel_other, maintenance, repair, insurance, subscription, tax, financing, tires, accessory, other. */
  category: string
  kind: string
  amount: ApiAmount
  note: string | null
  place: string | null
  place_category: string | null
  kwh: number | null
  litres: number | null
  recurring: boolean
  has_receipt: boolean | null
  source: string
  source_id: string
}

/** The toll total a motorway operator billed for a month; it replaces the individual tolls of that month in the totals. */
export interface TollInvoice {
  id: string
  vehicle_id: string
  /** YYYY-MM, in the reporting timezone. */
  month: string
  total: number
  note: string | null
  version: number
  updated_at: string
  /** What the tolls entered or estimated on the trips of the month add up to. */
  trip_tolls: number
  /** total - trip_tolls: positive when the invoice is higher than the trips' tolls. */
  gap: number
}

export interface TollInvoiceMonth {
  month: string
  trip_tolls: number
  invoice: TollInvoice | null
}

export interface TollInvoiceList {
  currency: string
  invoices: TollInvoice[]
  /** The latest months, the current one first, with or without an invoice. */
  months: TollInvoiceMonth[]
}

export interface CostEntriesResponse {
  vehicle_id: string
  currency: string
  count: number
  paid_total: ApiAmount
  by_category: { category: string; count: number; amount: ApiAmount }[]
  carpool_received: ApiAmount
  net_total: ApiAmount
  distance_km: number
  entries: CostEntryLine[]
  next_offset: number | null
}
