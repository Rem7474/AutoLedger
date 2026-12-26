import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, disposePinia, getActivePinia, setActivePinia } from 'pinia'

const mocks = vi.hoisted(() => ({ list: vi.fn(), remove: vi.fn(), enqueue: vi.fn(), fetchVehicles: vi.fn(), auth: { user: { id: 'account-A' } as { id: string } | null, isAuthenticated: true, verify: vi.fn() } }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => mocks.auth }))
vi.mock('@/services/offlineQueue', () => ({ listQueuedMutations: mocks.list, removeQueuedMutation: mocks.remove, enqueueMutation: mocks.enqueue }))
vi.mock('@/stores/vehicle', () => ({ useVehicleStore: () => ({ lastSyncTimestamp: 0, fetchVehicles: mocks.fetchVehicles }) }))
import { nextTick } from 'vue'
import { reportReached, reportUnreachable } from '@/services/reachability'
import { useOfflineStore } from './offline'

beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
  vi.stubGlobal('navigator', { onLine: true })
  mocks.auth.user = { id: 'account-A' }
  mocks.list.mockResolvedValue([{ id: 'queued-1', accountId: 'account-A', method: 'POST', endpoint: '/vehicles/v1/fuel', body: '{}', label: 'Fill-up', createdAt: 1 }])
})
afterEach(() => {
  // The stores of a test stop following the connection with it
  disposePinia(getActivePinia()!)
  vi.unstubAllGlobals()
})

it('renews the session and removes a queued record only after a successful retry', async () => {
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(new Response('{}', { status: 401 }))
    .mockResolvedValueOnce(new Response('{}', { status: 200 }))
    .mockResolvedValueOnce(new Response('{}', { status: 201 }))
  mocks.remove.mockImplementation(async () => mocks.list.mockResolvedValue([]))
  vi.stubGlobal('fetch', fetchMock)
  const store = useOfflineStore()
  await store.flush()
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/vehicles/v1/fuel', '/api/auth/refresh', '/api/vehicles/v1/fuel'])
  expect(fetchMock.mock.calls[2]).toEqual(fetchMock.mock.calls[0])
  expect(mocks.remove).toHaveBeenCalledWith('queued-1')
  expect(store.pendingCount).toBe(0)
})

it('retains the queued record if the refresh session is no longer valid', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401 })))
  const store = useOfflineStore()
  await store.flush()
  expect(mocks.remove).not.toHaveBeenCalled()
  expect(store.pendingCount).toBe(1)
  expect(store.failures).toEqual([])
})


it('does not replay another account or legacy entries and resumes the owner queue', async () => {
  mocks.auth.user = { id: 'account-B' }
  const fetchMock = vi.fn(async () => new Response('{}', { status: 201 }))
  vi.stubGlobal('fetch', fetchMock)
  const store = useOfflineStore()
  await store.flush()
  expect(fetchMock).not.toHaveBeenCalled()
  expect(mocks.remove).not.toHaveBeenCalled()
  expect(store.pendingCount).toBe(0)
  mocks.auth.user = { id: 'account-A' }
  mocks.remove.mockImplementation(async () => mocks.list.mockResolvedValue([]))
  await store.flush()
  expect(fetchMock).toHaveBeenCalledTimes(1)
  expect(mocks.remove).toHaveBeenCalledWith('queued-1')
  mocks.list.mockResolvedValue([{ id: 'legacy', endpoint: '/vehicles/v1/fuel', label: 'Old entry' }])
  await store.flush()
  expect(fetchMock).toHaveBeenCalledTimes(1)
  expect(mocks.remove).not.toHaveBeenCalledWith('legacy')
  expect(store.failures).toHaveLength(1)
})

it.each([403, 404])('retains offline work on recoverable access response %s', async (status) => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":"Access denied"}', { status })))
  const store = useOfflineStore()
  await store.flush()
  expect(mocks.remove).not.toHaveBeenCalled()
  expect(store.pendingCount).toBe(1)
  expect(store.failures).toEqual([{ label: 'Fill-up', error: 'Access denied' }])
})

it('does not remove or continue replay when the account changes during a request', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => {
    mocks.auth.user = { id: 'account-B' }
    return new Response('{}', { status: 201 })
  }))
  await useOfflineStore().flush()
  expect(mocks.remove).not.toHaveBeenCalled()
})

it('records the account when queueing and refuses an anonymous entry', async () => {
  vi.useFakeTimers()
  try {
    const store = useOfflineStore()
    const entry = { id: 'new', method: 'POST', endpoint: '/vehicles/v1/fuel', label: 'Fill-up', createdAt: 1 }
    await store.queue(entry)
    expect(mocks.enqueue).toHaveBeenCalledWith({ ...entry, accountId: 'account-A' })
    mocks.auth.user = null
    await expect(store.queue(entry)).rejects.toThrow()
    expect(mocks.enqueue).toHaveBeenCalledTimes(1)
  } finally { vi.useRealTimers() }
})

describe('losing and finding the server', () => {
  const settle = () => vi.advanceTimersByTimeAsync(0)
  beforeEach(() => {
    vi.useFakeTimers()
    reportReached()
    mocks.auth.isAuthenticated = true
    mocks.auth.verify.mockReset().mockResolvedValue(undefined)
    mocks.list.mockResolvedValue([])
  })
  afterEach(() => {
    reportReached()
    vi.useRealTimers()
  })

  it('asks the server until it answers, then reloads the pages', async () => {
    const store = useOfflineStore()
    reportUnreachable()
    await nextTick()
    expect(store.connectionLost).toBe(true)
    expect(mocks.fetchVehicles).not.toHaveBeenCalled()
    await settle()
    mocks.auth.verify.mockImplementationOnce(async () => {}).mockImplementationOnce(async () => reportReached())
    await vi.advanceTimersByTimeAsync(30_000)
    expect(store.connectionLost).toBe(false)
    expect(mocks.fetchVehicles).toHaveBeenCalledTimes(1)
    mocks.auth.verify.mockClear()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(mocks.auth.verify).not.toHaveBeenCalled()
  })

  it('reloads the pages of an app opened offline', async () => {
    vi.stubGlobal('navigator', { onLine: false })
    const listeners: Record<string, () => void> = {}
    vi.stubGlobal('window', { addEventListener: (name: string, fn: () => void) => (listeners[name] = fn) })
    useOfflineStore().start()
    await settle()
    listeners.online()
    await nextTick()
    await settle()
    expect(mocks.fetchVehicles).toHaveBeenCalledTimes(1)
  })

  it('does not reload the pages for one request that failed', async () => {
    const store = useOfflineStore()
    mocks.auth.verify.mockImplementation(async () => reportReached())
    reportUnreachable()
    await nextTick()
    await settle()
    expect(store.connectionLost).toBe(false)
    expect(mocks.fetchVehicles).not.toHaveBeenCalled()
  })

  it('follows the network of the device and does not reload when the session ended', async () => {
    const listeners: Record<string, () => void> = {}
    vi.stubGlobal('window', { addEventListener: (name: string, fn: () => void) => (listeners[name] = fn) })
    const store = useOfflineStore()
    store.start()
    listeners.offline()
    await nextTick()
    expect(store.connectionLost).toBe(true)
    mocks.auth.verify.mockImplementation(async () => { mocks.auth.isAuthenticated = false })
    listeners.online()
    await nextTick()
    await settle()
    expect(mocks.auth.verify).toHaveBeenCalled()
    expect(mocks.fetchVehicles).not.toHaveBeenCalled()

    // Back on a network where the server stays silent: asked at once
    mocks.auth.isAuthenticated = true
    reportUnreachable()
    mocks.auth.verify.mockClear()
    listeners.online()
    expect(mocks.auth.verify).toHaveBeenCalledTimes(1)
  })
})
