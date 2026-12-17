import { ref } from 'vue'

const MIN_CHECK_INTERVAL_MS = 60_000
const PERIODIC_CHECK_INTERVAL_MS = 30 * 60_000
const PRELOAD_RELOAD_KEY = 'autoledger:preload-reload-at'
const PRELOAD_RELOAD_COOLDOWN_MS = 30_000

const updateAvailable = ref(false)
const updating = ref(false)
const dismissed = ref(false)

let activeRegistration: ServiceWorkerRegistration | null = null
let lastCheckAt = 0
let reloading = false
let reloadFallbackTimer: ReturnType<typeof setTimeout> | null = null

export interface PwaUpdateDeps {
  swContainer?: Pick<ServiceWorkerContainer, 'register' | 'addEventListener' | 'controller'>
  doc?: Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'>
  win?: Pick<Window, 'addEventListener' | 'removeEventListener'>
  reload?: () => void
  now?: () => number
}

function triggerReload(reload: () => void) {
  if (reloading) return
  reloading = true
  if (reloadFallbackTimer) {
    clearTimeout(reloadFallbackTimer)
    reloadFallbackTimer = null
  }
  reload()
}

function watchInstalling(worker: ServiceWorker | null, hasController: () => boolean) {
  if (!worker) return
  worker.addEventListener('statechange', () => {
    if (worker.state === 'installed' && hasController()) {
      updateAvailable.value = true
      dismissed.value = false
    }
  })
}

export async function checkForPwaUpdate(now: () => number = Date.now): Promise<void> {
  if (!activeRegistration) return
  const t = now()
  if (t - lastCheckAt < MIN_CHECK_INTERVAL_MS) return
  lastCheckAt = t
  try {
    await activeRegistration.update()
  } catch (err) {
    console.warn('SW update check failed:', err)
  }
}

export function applyPwaUpdate(reload: () => void = () => window.location.reload()) {
  updating.value = true
  const waiting = activeRegistration?.waiting
  if (waiting) {
    waiting.postMessage({ type: 'SKIP_WAITING' })
    // Safety fallback if controllerchange does not fire within 1.5s
    reloadFallbackTimer = setTimeout(() => triggerReload(reload), 1500)
  } else {
    triggerReload(reload)
  }
}

export function dismissPwaUpdate() {
  dismissed.value = true
}

export async function initPwaUpdates(deps: PwaUpdateDeps = {}): Promise<() => void> {
  const swContainer =
    deps.swContainer ??
    (typeof navigator !== 'undefined' && 'serviceWorker' in navigator ? navigator.serviceWorker : undefined)
  if (!swContainer) return () => {}

  const doc = deps.doc ?? (typeof document !== 'undefined' ? document : undefined)
  const win = deps.win ?? (typeof window !== 'undefined' ? window : undefined)
  const reload = deps.reload ?? (() => window.location.reload())
  const now = deps.now ?? Date.now
  const hasController = () => Boolean(swContainer.controller)

  const onControllerChange = () => {
    if (updating.value) triggerReload(reload)
  }
  swContainer.addEventListener('controllerchange', onControllerChange)

  try {
    const registration = await swContainer.register('/sw.js', { updateViaCache: 'none' })
    activeRegistration = registration
    lastCheckAt = now()

    if (registration.waiting && hasController()) {
      updateAvailable.value = true
    }

    registration.addEventListener('updatefound', () => {
      watchInstalling(registration.installing, hasController)
    })
  } catch (err) {
    console.warn('SW registration failed:', err)
    return () => {}
  }

  const onVisibility = () => {
    if (doc?.visibilityState === 'visible') {
      void checkForPwaUpdate(now)
    }
  }
  const onOnline = () => {
    void checkForPwaUpdate(now)
  }

  doc?.addEventListener('visibilitychange', onVisibility)
  win?.addEventListener('online', onOnline)
  const intervalId = setInterval(() => {
    if (!doc || doc.visibilityState === 'visible') {
      void checkForPwaUpdate(now)
    }
  }, PERIODIC_CHECK_INTERVAL_MS)

  return () => {
    doc?.removeEventListener('visibilitychange', onVisibility)
    win?.removeEventListener('online', onOnline)
    clearInterval(intervalId)
  }
}

// Recover cleanly when a lazy route chunk from a previous deployment returns 404.
// Guarded by a short sessionStorage cooldown so a genuine network error never causes a reload loop.
export function installPreloadErrorRecovery(
  reload: () => void = () => window.location.reload(),
  now: () => number = Date.now,
  opts: {
    win?: Pick<Window, 'addEventListener' | 'removeEventListener'>
    storage?: Pick<Storage, 'getItem' | 'setItem'>
  } = {},
): () => void {
  const win = opts.win ?? (typeof window !== 'undefined' ? window : undefined)
  if (!win) return () => {}
  const storage = opts.storage ?? (typeof sessionStorage !== 'undefined' ? sessionStorage : undefined)

  const onPreloadError = (event: Event) => {
    try {
      const last = Number(storage?.getItem(PRELOAD_RELOAD_KEY) || '0')
      const current = now()
      if (current - last < PRELOAD_RELOAD_COOLDOWN_MS) return
      storage?.setItem(PRELOAD_RELOAD_KEY, String(current))
    } catch {
      // sessionStorage unavailable (private browsing): still allow one reload attempt
    }
    event.preventDefault()
    reload()
  }
  win.addEventListener('vite:preloadError', onPreloadError)
  return () => win.removeEventListener('vite:preloadError', onPreloadError)
}

export function usePwaUpdate() {
  return {
    updateAvailable,
    updating,
    dismissed,
    applyPwaUpdate,
    dismissPwaUpdate,
  }
}

// Test helper to reset module-level singleton state between unit tests.
export function resetPwaUpdateStateForTest() {
  updateAvailable.value = false
  updating.value = false
  dismissed.value = false
  activeRegistration = null
  lastCheckAt = 0
  reloading = false
  if (reloadFallbackTimer) {
    clearTimeout(reloadFallbackTimer)
    reloadFallbackTimer = null
  }
}
