import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

const updateLanguage = vi.fn()
const getMe = vi.fn()
const login = vi.fn()
const storage = new Map<string, string>()
const reads = vi.hoisted(() => ({ clear: vi.fn(async () => {}), account: vi.fn() }))

vi.mock('@/services/api', () => ({ api: { updateLanguage: (l: string) => updateLanguage(l), getMe: () => getMe(), logout: async () => ({}), login: (c: unknown) => login(c) } }))
vi.mock('@/i18n', () => ({ currentLocale: () => 'fr', t: (key: string) => key, i18n: {}, intlLocale: () => 'fr' }))
vi.mock('@/services/savedReads', () => ({ clearSavedReads: reads.clear, setSavedReadsAccount: reads.account }))
vi.mock('@/units', () => ({ setDistanceUnit: vi.fn(), setVolumeUnit: vi.fn() }))

describe('account language sync', () => {
  beforeEach(() => {
    vi.resetModules()
    setActivePinia(createPinia())
    updateLanguage.mockReset().mockResolvedValue({})
    getMe.mockReset()
    login.mockReset()
  })

  it('pushes the UI language when the account copy differs', async () => {
    const { syncAccountLanguage } = await import('./auth')
    syncAccountLanguage({ language: 'en' })
    expect(updateLanguage).toHaveBeenCalledWith('fr')
  })

  it('does nothing when the copies already match or there is no user', async () => {
    const { syncAccountLanguage } = await import('./auth')
    syncAccountLanguage({ language: 'fr' })
    syncAccountLanguage(null)
    expect(updateLanguage).not.toHaveBeenCalled()
  })

  it('syncs on session restore and on login', async () => {
    const { useAuthStore } = await import('./auth')
    const store = useAuthStore()
    getMe.mockResolvedValue({ language: 'en' })
    await store.init()
    expect(updateLanguage).toHaveBeenCalledTimes(1)
    login.mockResolvedValue({ user: { language: 'en' } })
    await store.login({ email: 'a@b.c', password: 'x' })
    expect(updateLanguage).toHaveBeenCalledTimes(2)
  })

  it('ignores a failing language update', async () => {
    updateLanguage.mockRejectedValue(new Error('offline'))
    const { syncAccountLanguage } = await import('./auth')
    expect(() => syncAccountLanguage({ language: 'en' })).not.toThrow()
  })

  it('deduplicates concurrent init calls so /auth/me fires once on boot', async () => {
    let resolveMe!: (v: unknown) => void
    getMe.mockImplementation(() => new Promise((resolve) => { resolveMe = resolve }))
    const { useAuthStore } = await import('./auth')
    const store = useAuthStore()
    const p1 = store.init()
    const p2 = store.init()
    resolveMe({ language: 'fr' })
    await Promise.all([p1, p2])
    expect(getMe).toHaveBeenCalledTimes(1)
    expect(store.isAuthenticated).toBe(true)
  })
})

describe('opening the app without an answer from the server', () => {
  beforeEach(() => {
    vi.resetModules()
    setActivePinia(createPinia())
    vi.clearAllMocks()
    updateLanguage.mockResolvedValue({})
    storage.clear()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => void storage.set(k, v),
      removeItem: (k: string) => void storage.delete(k),
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  // A page load: a new store, the same device
  async function load(answer: () => Promise<unknown>) {
    vi.resetModules()
    setActivePinia(createPinia())
    const { NetworkError, SignedOutError } = await import('@/services/apiError')
    getMe.mockImplementation(answer)
    const { useAuthStore } = await import('./auth')
    const store = useAuthStore()
    return { store, NetworkError, SignedOutError }
  }
  const anna = { id: 'anna', language: 'fr' }

  it('opens for the last user, and checks the session when the server is back', async () => {
    await (await load(async () => anna)).store.init()
    const { store, NetworkError, SignedOutError } = await load(async () => undefined)
    getMe.mockRejectedValue(new NetworkError())
    await store.init()
    expect(store.status).toBe('offline')
    expect(store.isAuthenticated).toBe(true)
    expect(store.user).toEqual(anna)
    expect(reads.account).toHaveBeenLastCalledWith('anna')

    await store.verify()
    expect(store.status).toBe('offline')
    getMe.mockResolvedValue(anna)
    await store.verify()
    expect(store.status).toBe('authenticated')

    getMe.mockRejectedValue(new SignedOutError('expired'))
    await store.verify()
    expect(store.status).toBe('unauthenticated')
    expect(storage.has('teslacost_last_user')).toBe(false)
  })

  it('asks to sign in when nobody signed in on the device', async () => {
    const { store, NetworkError } = await load(async () => undefined)
    getMe.mockRejectedValue(new NetworkError())
    await store.init()
    expect(store.status).toBe('unauthenticated')
  })

  it('drops what the device kept on sign-out and for another account', async () => {
    const { store } = await load(async () => anna)
    await store.init()
    reads.clear.mockClear()
    await store.verify()
    expect(reads.clear).not.toHaveBeenCalled()
    login.mockResolvedValue({ user: { id: 'ben', language: 'fr' } })
    await store.login({ email: 'b@b.c', password: 'x' })
    expect(reads.clear).toHaveBeenCalledTimes(1)
    await store.logout()
    expect(reads.clear).toHaveBeenCalledTimes(2)
    expect(reads.account).toHaveBeenLastCalledWith(null)
    expect(storage.has('teslacost_last_user')).toBe(false)
  })
})
