import { createRouter, createWebHistory, type RouteComponent, type RouteRecordRaw } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { rememberLoginRedirect, takeLoginRedirect } from '@/utils/loginRedirect'
import { installViewTransitions } from '@/utils/viewTransition'
import { backEntryHeld, releaseBackEntry } from '@/composables/useEscapeToClose'
import { replaceOverHeldEntry } from '@/utils/backEntryNavigation'
import { installScrollMemory } from '@/utils/scrollMemory'
import { energyRedirect, listRedirect } from '@/utils/listRedirects'
import { useVehicleStore } from '@/stores/vehicle'
import { capabilityRedirect } from '@/utils/capabilityRoutes'
import { resolveQueryVehicleId } from '@/utils/vehicleQuery'

// Every view is its own chunk, loaded on first navigation: the sign-in page does not download the whole app.
// A page that needs a signed-in session; `needsVehicle` marks the pages about a vehicle: without one the shell shows a
// single "add a vehicle first" state in their place.
const authRoute = (path: string, name: string, component: RouteComponent, needsVehicle = false): RouteRecordRaw => ({
  path,
  name,
  component,
  meta: { requiresAuth: true, needsVehicle },
})

const router = createRouter({
  history: createWebHistory(),
  routes: [
    authRoute('/', 'dashboard', () => import('@/views/DashboardView.vue'), true),
    {
      // Where an assistant sends the user to approve its access. Signing in first brings the user back here. A page of
      // its own, outside the shell: no tab bar or vehicle picker between the user and the decision.
      path: '/oauth/authorize',
      name: 'oauth-authorize',
      component: () => import('@/views/OAuthAuthorizeView.vue'),
      meta: { requiresAuth: true, resumeAfterLogin: true, bare: true },
    },
    // Former address of the household fleet page: it is the home page with every vehicle
    { path: '/fleet', redirect: { path: '/', query: { scope: 'all' } } },
    authRoute('/drives', 'drives', () => import('@/views/DrivesView.vue'), true),
    // Former address of the carpools: a segment of the trips page
    { path: '/carpools', redirect: (to) => ({ path: '/drives', query: { ...to.query, tab: 'CARPOOLS' } }) },
    authRoute('/odometer', 'odometer', () => import('@/views/ManualTrackingView.vue'), true),
    {
      // Former address of the odometer page; the energy estimate and the fill-ups moved to the consumption page
      path: '/manual',
      redirect: (to) => {
        const tab = String(to.query.tab ?? '').toUpperCase()
        if (tab === 'ENERGY') return { path: '/consumption', query: { tab: 'ESTIMATE' } }
        if (tab === 'FUEL') return { path: '/consumption', query: { tab: 'FUEL' } }
        return { path: '/odometer' }
      },
    },
    authRoute('/comparison', 'comparison', () => import('@/views/ComparisonView.vue'), true),
    authRoute('/tires', 'tires', () => import('@/views/TiresView.vue'), true),
    {
      path: '/expenses',
      name: 'expenses',
      component: () => import('@/views/ExpensesView.vue'),
      meta: { requiresAuth: true, needsVehicle: true },
      // Maintenance and reminders moved to their own menu entry
      beforeEnter: (to) => {
        const tab = String(to.query.tab ?? '').toUpperCase()
        if (tab === 'MAINTENANCE' || tab === 'REMINDERS') return { name: 'maintenance', query: to.query, replace: true }
        if (tab === 'CHARGES') return { name: 'consumption', query: to.query, replace: true }
        const list = listRedirect('expenses', to.query.tab)
        if (list) return { ...list, replace: true }
      },
    },
    {
      path: '/maintenance',
      name: 'maintenance',
      component: () => import('@/views/ExpensesView.vue'),
      meta: { requiresAuth: true, needsVehicle: true, section: 'maintenance' },
      beforeEnter: (to) => {
        const tab = String(to.query.tab ?? '').toUpperCase()
        if (['TOLLS', 'DOCUMENTS'].includes(tab)) return { name: 'expenses', query: to.query, replace: true }
        if (['CHARGES', 'EFFICIENCY', 'ESTIMATE', 'FUEL'].includes(tab)) return { name: 'consumption', query: to.query, replace: true }
        // The maintenance list is read on the Costs page; `add` (the quick entry) goes with it
        const list = listRedirect('maintenance', to.query.tab)
        if (list) return { ...list, query: { ...list.query, ...(to.query.add ? { add: to.query.add } : {}) }, replace: true }
      },
    },
    {
      path: '/consumption',
      name: 'consumption',
      component: () => import('@/views/ExpensesView.vue'),
      meta: { requiresAuth: true, needsVehicle: true, section: 'consumption' },
    },
    // Former address of the energy page: its tools moved to the consumption page, its lists to the Costs page
    {
      path: '/energy',
      redirect: (to) => energyRedirect(to.query),
    },
    authRoute('/costs', 'costs', () => import('@/views/CostsView.vue'), true),
    authRoute('/vehicle', 'vehicle', () => import('@/views/VehicleView.vue'), true),
    authRoute('/vehicles', 'vehicles', () => import('@/views/VehiclesView.vue')),
    authRoute('/account', 'account', () => import('@/views/AccountView.vue')),
    {
      path: '/login',
      name: 'login',
      component: () => import('@/views/LoginView.vue'),
    },
    {
      path: '/register',
      name: 'register',
      component: () => import('@/views/RegisterView.vue'),
    },
    {
      path: '/onboarding',
      name: 'onboarding',
      component: () => import('@/views/OnboardingView.vue'),
    },
    {
      // OIDC SSO callback — the API has already set the session cookies before redirecting here.
      path: '/oidc-callback',
      name: 'oidc-callback',
      component: () => import('@/views/OIDCCallbackView.vue'),
    },
    // Any other address: a page that says so (signed-out visitors are sent to the sign-in like for every page)
    authRoute('/:pathMatch(.*)*', 'not-found', () => import('@/views/NotFoundView.vue')),
  ],
})

let checkedOnboarding = false
let needsOnboarding = false

async function checkOnboardingStatus() {
  if (checkedOnboarding) return needsOnboarding
  try {
    const res = await fetch('/api/auth/config')
    if (res.ok) {
      const data = await res.json()
      needsOnboarding = !!data.needs_onboarding
      checkedOnboarding = true
    }
  } catch {
    // fallback
  }
  return needsOnboarding
}

router.beforeEach(async (to, _from, next) => {
  const authStore = useAuthStore()

  // The access token lives in an HttpOnly cookie the SPA can't read directly, so the very
  // first navigation of a page load must ask the API whether the session cookie is valid
  // before it can decide where to route. Subsequent navigations reuse the resolved status.
  if (authStore.status === 'unknown') {
    await authStore.init()
  }

  // On first startup without account, route to onboarding
  if (!authStore.isAuthenticated) {
    const isFirstRun = await checkOnboardingStatus()
    if (isFirstRun && to.name !== 'onboarding') {
      return next({ name: 'onboarding' })
    }
  }

  if (to.meta.requiresAuth && !authStore.isAuthenticated) {
    if (to.meta.resumeAfterLogin) rememberLoginRedirect(to.fullPath)
    next({ name: 'login' })
  } else if (
    (to.name === 'login' || to.name === 'register' || to.name === 'onboarding') &&
    authStore.isAuthenticated
  ) {
    next({ name: 'dashboard' })
  } else if (to.name === 'dashboard' && authStore.isAuthenticated) {
    // Signing in lands on the dashboard: a page that was waiting for the sign-in comes first.
    const resume = takeLoginRedirect()
    if (resume) next(resume)
    else next()
  } else {
    next()
  }
})

// A page that needs a capability the active vehicle lacks (the trips of a combustion vehicle no source feeds) sends to the
// home of the vehicle, so an old address or a vehicle switch never leaves an empty page.
router.beforeEach(async (to) => {
  const authStore = useAuthStore()
  if (!authStore.isAuthenticated || !to.meta.needsVehicle) return
  const vehicleStore = useVehicleStore()
  await vehicleStore.ensureVehicles()
  // Deep link to a specific vehicle (`?v=<id>`): select it before capability checks run
  const queryVehicleId = resolveQueryVehicleId(to.query.v, vehicleStore.vehicles)
  if (queryVehicleId && vehicleStore.activeVehicleId !== queryVehicleId) {
    vehicleStore.setActiveVehicle(queryVehicleId)
  }
  const target = capabilityRedirect(to.name, vehicleStore.capabilities)
  if (target) return { path: target, replace: true }
})

// A layer (modal, sheet) holds a history entry for the system Back. A navigation to another page replaces that entry
// instead of stacking on it, so Back from the new page goes to the page before, not to a copy of the one left.
let replacedOverEntry: string | null = null
router.beforeEach((to, from) => {
  if (!replaceOverHeldEntry(backEntryHeld(), to, from, replacedOverEntry)) return
  replacedOverEntry = to.fullPath
  return { path: to.path, query: to.query, hash: to.hash, replace: true }
})
router.afterEach((to, from, failure) => {
  replacedOverEntry = null
  if (!failure && to.path !== from.path) releaseBackEntry()
})

installScrollMemory(router, { scroller: () => document.querySelector<HTMLElement>('.app-scroll') })
installViewTransitions(router)

// A new deployment removes the hashed chunks of the previous build: a navigation that fails to fetch one reloads the
// page on the target route once, which gets the current index and its chunks.
router.onError((error, to) => {
  const message = String((error as Error)?.message ?? error)
  if (!/Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed/i.test(message)) return
  const key = 'al-chunk-reload'
  try {
    if (sessionStorage.getItem(key) === to.fullPath) return
    sessionStorage.setItem(key, to.fullPath)
  } catch {
    // storage blocked: reload anyway, a second failure is not retried by the browser's cache-busting reload
  }
  window.location.assign(to.fullPath)
})

router.afterEach(() => {
  try {
    sessionStorage.removeItem('al-chunk-reload')
  } catch {
    // storage blocked
  }
})

export default router
