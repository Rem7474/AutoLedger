import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  applyPwaUpdate,
  checkForPwaUpdate,
  dismissPwaUpdate,
  initPwaUpdates,
  installPreloadErrorRecovery,
  resetPwaUpdateStateForTest,
  usePwaUpdate,
} from './usePwaUpdate'

type Listener = (...args: any[]) => void

function makeTarget() {
  const listeners = new Map<string, Listener[]>()
  return {
    addEventListener(type: string, cb: Listener) {
      listeners.set(type, [...(listeners.get(type) ?? []), cb])
    },
    removeEventListener(type: string, cb: Listener) {
      listeners.set(type, (listeners.get(type) ?? []).filter((fn) => fn !== cb))
    },
    emit(type: string, ...args: any[]) {
      for (const cb of listeners.get(type) ?? []) cb(...args)
    },
  }
}

function makeMockWorker(initialState: ServiceWorkerState = 'installing') {
  return {
    ...makeTarget(),
    state: initialState,
    postMessage: vi.fn(),
  }
}

function makeMockRegistration(opts: { waiting?: ReturnType<typeof makeMockWorker> | null } = {}) {
  return {
    ...makeTarget(),
    waiting: opts.waiting ?? null,
    installing: null as ReturnType<typeof makeMockWorker> | null,
    update: vi.fn().mockResolvedValue(undefined),
  }
}

function makeMockSwContainer(reg: ReturnType<typeof makeMockRegistration>, hasController: boolean) {
  return {
    ...makeTarget(),
    controller: hasController ? ({} as ServiceWorker) : null,
    register: vi.fn().mockResolvedValue(reg),
  }
}

function makeMemoryStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v)
    },
  }
}

describe('usePwaUpdate', () => {
  let cleanups: Array<() => void> = []

  beforeEach(() => {
    resetPwaUpdateStateForTest()
    cleanups = []
  })

  afterEach(() => {
    for (const fn of cleanups) fn()
    vi.useRealTimers()
  })

  it('flags an update immediately when a waiting worker already exists with an active controller', async () => {
    const waiting = makeMockWorker('installed')
    const reg = makeMockRegistration({ waiting })
    const swContainer = makeMockSwContainer(reg, true)

    cleanups.push(await initPwaUpdates({ swContainer: swContainer as any }))

    expect(swContainer.register).toHaveBeenCalledWith('/sw.js', { updateViaCache: 'none' })
    expect(usePwaUpdate().updateAvailable.value).toBe(true)
  })

  it('ignores first install when there is no controller yet', async () => {
    const reg = makeMockRegistration()
    const swContainer = makeMockSwContainer(reg, false)

    cleanups.push(await initPwaUpdates({ swContainer: swContainer as any }))

    const worker = makeMockWorker('installing')
    reg.installing = worker
    reg.emit('updatefound')
    worker.state = 'installed'
    worker.emit('statechange')

    expect(usePwaUpdate().updateAvailable.value).toBe(false)
  })

  it('detects a newly installed update, posts SKIP_WAITING, and reloads on controllerchange', async () => {
    const reg = makeMockRegistration()
    const swContainer = makeMockSwContainer(reg, true)
    const reload = vi.fn()

    cleanups.push(await initPwaUpdates({ swContainer: swContainer as any, reload }))

    const worker = makeMockWorker('installing')
    reg.installing = worker
    reg.emit('updatefound')
    worker.state = 'installed'
    reg.waiting = worker
    worker.emit('statechange')

    expect(usePwaUpdate().updateAvailable.value).toBe(true)

    dismissPwaUpdate()
    expect(usePwaUpdate().dismissed.value).toBe(true)

    applyPwaUpdate(reload)
    expect(worker.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' })
    expect(reload).not.toHaveBeenCalled()

    swContainer.emit('controllerchange')
    expect(reload).toHaveBeenCalledTimes(1)

    // Subsequent controllerchange events must not trigger a second reload
    swContainer.emit('controllerchange')
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('throttles update checks under 60s and checks again on visibilitychange after cooldown', async () => {
    const reg = makeMockRegistration()
    const swContainer = makeMockSwContainer(reg, true)
    const doc = { ...makeTarget(), visibilityState: 'visible' as DocumentVisibilityState }
    const win = makeTarget()
    let clock = 100_000

    cleanups.push(
      await initPwaUpdates({
        swContainer: swContainer as any,
        doc: doc as any,
        win: win as any,
        now: () => clock,
      }),
    )

    await checkForPwaUpdate(() => clock)
    expect(reg.update).not.toHaveBeenCalled()

    clock += 61_000
    doc.emit('visibilitychange')
    expect(reg.update).toHaveBeenCalledTimes(1)
  })

  it('reloads once on vite:preloadError and suppresses loops within cooldown', () => {
    const reload = vi.fn()
    const win = makeTarget()
    const storage = makeMemoryStorage()
    let clock = 500_000

    cleanups.push(installPreloadErrorRecovery(reload, () => clock, { win: win as any, storage }))

    const first = new Event('vite:preloadError', { cancelable: true })
    win.emit('vite:preloadError', first)
    expect(first.defaultPrevented).toBe(true)
    expect(reload).toHaveBeenCalledTimes(1)

    // Immediate second error within 30s cooldown does not loop
    clock += 5_000
    const second = new Event('vite:preloadError', { cancelable: true })
    win.emit('vite:preloadError', second)
    expect(second.defaultPrevented).toBe(false)
    expect(reload).toHaveBeenCalledTimes(1)

    // After cooldown expires, recovery works again
    clock += 31_000
    const third = new Event('vite:preloadError', { cancelable: true })
    win.emit('vite:preloadError', third)
    expect(third.defaultPrevented).toBe(true)
    expect(reload).toHaveBeenCalledTimes(2)
  })

  it('handles missing serviceWorker, registration failure, and update errors gracefully', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      // No swContainer available
      const noopCleanup = await initPwaUpdates({})
      noopCleanup()
      await checkForPwaUpdate()

      // Registration throws
      const failingContainer = {
        ...makeTarget(),
        controller: null,
        register: vi.fn().mockRejectedValue(new Error('blocked')),
      }
      const failCleanup = await initPwaUpdates({ swContainer: failingContainer as any })
      failCleanup()
      expect(warn).toHaveBeenCalled()

      // Update check throws
      const reg = makeMockRegistration()
      reg.update.mockRejectedValue(new Error('offline'))
      const okContainer = makeMockSwContainer(reg, true)
      let clock = 100_000
      cleanups.push(await initPwaUpdates({ swContainer: okContainer as any, now: () => clock }))
      clock += 61_000
      await checkForPwaUpdate(() => clock)
      expect(reg.update).toHaveBeenCalledTimes(1)
    } finally {
      warn.mockRestore()
    }
  })

  it('reloads via fallback when applyPwaUpdate has no waiting worker or controllerchange stalls', async () => {
    vi.useFakeTimers()
    const reloadDirect = vi.fn()
    applyPwaUpdate(reloadDirect)
    expect(reloadDirect).toHaveBeenCalledTimes(1)

    resetPwaUpdateStateForTest()
    const waiting = makeMockWorker('installed')
    const reg = makeMockRegistration({ waiting })
    const swContainer = makeMockSwContainer(reg, true)
    const reloadFallback = vi.fn()
    cleanups.push(await initPwaUpdates({ swContainer: swContainer as any, reload: reloadFallback }))

    applyPwaUpdate(reloadFallback)
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' })
    expect(reloadFallback).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1500)
    expect(reloadFallback).toHaveBeenCalledTimes(1)
  })

  it('checks for updates on online event and periodic interval, and cleans up listeners', async () => {
    vi.useFakeTimers()
    const reg = makeMockRegistration()
    const swContainer = makeMockSwContainer(reg, true)
    const doc = { ...makeTarget(), visibilityState: 'visible' as DocumentVisibilityState }
    const win = makeTarget()
    let clock = 100_000

    const stop = await initPwaUpdates({
      swContainer: swContainer as any,
      doc: doc as any,
      win: win as any,
      now: () => clock,
    })

    clock += 61_000
    win.emit('online')
    expect(reg.update).toHaveBeenCalledTimes(1)

    clock += 30 * 60_000
    vi.advanceTimersByTime(30 * 60_000)
    expect(reg.update).toHaveBeenCalledTimes(2)

    stop()
    clock += 61_000
    win.emit('online')
    doc.emit('visibilitychange')
    expect(reg.update).toHaveBeenCalledTimes(2)
  })

  it('still reloads once on vite:preloadError when sessionStorage throws', () => {
    const reload = vi.fn()
    const win = makeTarget()
    const brokenStorage = {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('denied')
      },
    }
    cleanups.push(installPreloadErrorRecovery(reload, Date.now, { win: win as any, storage: brokenStorage }))

    const evt = new Event('vite:preloadError', { cancelable: true })
    win.emit('vite:preloadError', evt)
    expect(evt.defaultPrevented).toBe(true)
    expect(reload).toHaveBeenCalledTimes(1)
  })
})
