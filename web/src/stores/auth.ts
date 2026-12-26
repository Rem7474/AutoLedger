import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { api } from '@/services/api'
import { currentLocale } from '@/i18n'
import { setDistanceUnit, setVolumeUnit } from '@/units'
import { setReportingTimezone } from '@/utils/reportingTime'
import { SignedOutError } from '@/services/apiError'
import { clearSavedReads, setSavedReadsAccount } from '@/services/savedReads'

// The access/refresh tokens live in HttpOnly cookies set by the API — this store never
// holds a token value, only whether the current cookie-backed session is valid.
// `offline`: the session could not be checked, the app opens on what the device kept for the last user.
type AuthStatus = 'unknown' | 'offline' | 'authenticated' | 'unauthenticated'

// Reminder and sync-failure webhooks are built outside any request, so the server keeps its own copy
// of the language. The UI's language is the source: push it whenever the account's copy differs.
export function syncAccountLanguage(user: { language?: string } | null | undefined) {
  const locale = currentLocale()
  if (user && user.language !== locale) api.updateLanguage(locale).catch(() => {})
}

// The last user signed in on this device (no token): who the app opens for when the server cannot be asked
const LAST_USER_KEY = 'teslacost_last_user'

function rememberedUser(): any | null {
  try {
    return JSON.parse(localStorage.getItem(LAST_USER_KEY) ?? 'null')
  } catch {
    return null
  }
}

function remember(user: any | null) {
  try {
    if (user) localStorage.setItem(LAST_USER_KEY, JSON.stringify(user))
    else localStorage.removeItem(LAST_USER_KEY)
  } catch {
    // Storage blocked: the app only opens online
  }
}

export const useAuthStore = defineStore('auth', () => {
  const status = ref<AuthStatus>('unknown')
  const user = ref<any | null>(null)
  const isAuthenticated = computed(() => status.value === 'authenticated' || status.value === 'offline')
  let verifying: Promise<void> | null = null

  function applyUser(next: any | null) {
    user.value = next
    setDistanceUnit(next?.distance_unit)
    setVolumeUnit(next?.volume_unit)
    setReportingTimezone(next?.reporting_timezone)
    setSavedReadsAccount(next?.id ?? null)
  }

  function signIn(next: any) {
    // The copies kept for offline use belong to one account
    if (rememberedUser()?.id !== next?.id) void clearSavedReads()
    remember(next)
    applyUser(next)
    status.value = 'authenticated'
    syncAccountLanguage(next)
  }

  function signOut() {
    applyUser(null)
    remember(null)
    void clearSavedReads()
    status.value = 'unauthenticated'
  }

  // Resolves the session status once by asking the API (cookies are sent automatically).
  // Safe to call concurrently (router guard + App mount): shares the in-flight request so /auth/me fires once.
  async function init() {
    if (status.value === 'unknown') await verify()
  }

  /** Asks the API whether the session is valid. Without an answer, the last user of the device keeps the app open. */
  function verify(): Promise<void> {
    verifying ??= check().finally(() => {
      verifying = null
    })
    return verifying
  }

  async function check() {
    try {
      signIn(await api.getMe())
    } catch (err) {
      if (err instanceof SignedOutError) return signOut()
      if (status.value !== 'unknown') return
      const last = rememberedUser()
      applyUser(last)
      status.value = last ? 'offline' : 'unauthenticated'
    }
  }

  async function login(credentials: { email: string; password: string }) {
    const res = await api.login(credentials)
    signIn(res.user)
  }

  async function register(payload: { email: string; password: string }) {
    const res = await api.register(payload)
    signIn(res.user)
  }

  async function logout() {
    try {
      await api.logout()
    } catch {
      // Ignorer les erreurs réseau lors de la déconnexion
    }
    signOut()
  }

  return {
    status,
    user,
    isAuthenticated,
    init,
    verify,
    login,
    register,
    logout,
  }
})
