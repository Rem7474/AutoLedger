<script setup lang="ts">
import { onMounted, onUnmounted, computed, watch, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { APP_NAME } from '@/brand'
import { useAuthStore } from '@/stores/auth'
import { useVehicleStore } from '@/stores/vehicle'
import { useOfflineStore } from '@/stores/offline'
import Navigation from '@/components/Navigation.vue'
import TopBar from '@/components/TopBar.vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import ToastHost from '@/components/ToastHost.vue'
import ConnectionBanner from '@/components/ConnectionBanner.vue'
import PwaUpdateBanner from '@/components/PwaUpdateBanner.vue'
import PullRefreshIndicator from '@/components/PullRefreshIndicator.vue'
import { usePullToRefresh } from '@/composables/usePullToRefresh'
import { savedDataAt } from '@/services/reachability'
import LoadError from '@/components/LoadError.vue'
import NoVehicleState from '@/components/NoVehicleState.vue'
import QuickAddSheet from '@/components/quickadd/QuickAddSheet.vue'
import QuickAddFab from '@/components/quickadd/QuickAddFab.vue'
import { useQuickAddFab } from '@/composables/useQuickAddFab'

const route = useRoute()
const router = useRouter()
const { t } = useI18n()

const ROUTE_TITLE_KEYS: Record<string, string> = {
  dashboard: 'shell.nav.dashboard',
  drives: 'shell.nav.drives',
  energy: 'shell.nav.energy',
  costs: 'shell.nav.expenses',
  vehicle: 'shell.nav.vehicle',
  tires: 'shell.nav.tires',
  odometer: 'shell.nav.odometer',
  maintenance: 'shell.nav.maintenance',
  comparison: 'shell.nav.comparison',
  vehicles: 'shell.nav.vehicles',
  account: 'shell.nav.account',
  login: 'auth.loginView.signInTo',
  register: 'auth.registerView.createAnAccount',
  onboarding: 'onboarding.onboardingView.welcomeTo',
  'not-found': 'shell.notFound.title',
}

const pageTitle = computed(() => {
  const key = ROUTE_TITLE_KEYS[String(route.name)]
  return key ? t(key, { APP_NAME }) : APP_NAME
})

watch(
  pageTitle,
  (title) => {
    document.title = title === APP_NAME ? APP_NAME : `${title} · ${APP_NAME}`
  },
  { immediate: true }
)
const authStore = useAuthStore()
const vehicleStore = useVehicleStore()
const { canQuickAdd } = useQuickAddFab()

const showDashboardLayout = computed(() => {
  return (
    authStore.isAuthenticated &&
    route.name !== 'onboarding' &&
    route.name !== 'login' &&
    route.name !== 'register' &&
    !route.meta.bare
  )
})

// The vehicles could not be read: neither their pages nor the list of vehicles can say there is none
const vehiclesUnavailable = computed(
  () => vehicleStore.loadError !== null && !vehicleStore.activeVehicle && (!!route.meta.needsVehicle || route.name === 'vehicles')
)

const offlineStore = useOfflineStore()
const isDemo = ref(false)
const scroller = ref<HTMLElement | null>(null)
const { offset: pullOffset, armed: pullArmed, pulling, refreshing } = usePullToRefresh(scroller)

// Pages follow the server-side synchronization while the user is signed in
watch(
  () => authStore.isAuthenticated,
  (authenticated) => (authenticated ? vehicleStore.startAutoRefresh() : vehicleStore.stopAutoRefresh()),
  { immediate: true }
)
// The session ended while the app was open (found out when the network came back)
watch(
  () => authStore.isAuthenticated,
  (authenticated) => {
    if (!authenticated && route.meta.requiresAuth) void router.replace('/login')
  }
)
// The date of the saved data is the one of the page on screen
watch(() => route.path, () => (savedDataAt.value = null))
onUnmounted(() => vehicleStore.stopAutoRefresh())

onMounted(async () => {
  offlineStore.start()
  fetch('/api/auth/config')
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => (isDemo.value = !!data?.demo))
    .catch(() => {})
  await authStore.init()
  if (authStore.isAuthenticated) {
    await vehicleStore.fetchVehicles()
    vehicleStore.resumeRunningSync()
  }
})
</script>

<template>
  <div v-if="showDashboardLayout" class="flex h-dvh overflow-hidden bg-slate-950">
    <a href="#main-content" class="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[100] focus:rounded-lg focus:bg-rose-600 focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white">{{ $t('shell.a11y.skipToContent') }}</a>
    <Navigation />
    <!-- The bottom padding of a phone clears the tab bar, and the "+" when there is one: the last row stays readable -->
    <div
      ref="scroller"
      class="app-scroll flex-1 flex flex-col min-w-0 overflow-y-auto overflow-x-hidden md:pb-0"
      :class="canQuickAdd ? 'max-md:pb-[calc(var(--above-fab)-1rem)] max-md:scroll-pb-(--above-fab)' : 'max-md:pb-[calc(5.5rem+env(safe-area-inset-bottom))]'"
    >
      <TopBar />
      <ConnectionBanner />
      <PullRefreshIndicator :offset="pullOffset" :armed="pullArmed" :pulling="pulling" :refreshing="refreshing" />
      <div v-if="isDemo" role="status" class="bg-warning-500/10 border-b border-warning-500/20 px-4 py-2 text-center text-xs font-medium text-warning-300">
        {{ $t('shell.app.demoBanner') }}
      </div>
      <main id="main-content" tabindex="-1" class="flex-1 p-4 md:p-6 max-w-7xl w-full mx-auto focus:outline-none">
        <h1 class="sr-only">{{ pageTitle }}</h1>
        <!-- Attente de l'initialisation du store véhicule pour éviter un affichage vide au refresh -->
        <div v-if="!vehicleStore.isInitialized" class="flex flex-col items-center justify-center py-28 space-y-4">
          <div class="w-9 h-9 border-3 border-rose-500 border-t-transparent rounded-full animate-spin"></div>
          <p class="text-xs font-medium text-slate-400">{{ $t('shell.app.loadingYourVehicle') }}</p>
        </div>
        <LoadError v-else-if="vehiclesUnavailable" :message="vehicleStore.loadError ?? ''" @retry="vehicleStore.fetchVehicles()" />
        <!-- A page about a vehicle, and no vehicle: one state instead of the empty forms and figures of the page -->
        <NoVehicleState v-else-if="route.meta.needsVehicle && !vehicleStore.activeVehicle" />
        <router-view v-else />
      </main>
    </div>
    <!-- After the page in the DOM: the focus reaches it once the content is done -->
    <QuickAddFab />
  </div>

  <div v-else class="h-full overflow-y-auto bg-slate-950">
    <router-view />
  </div>

  <QuickAddSheet v-if="showDashboardLayout" />
  <ConfirmModal />
  <PwaUpdateBanner />
  <ToastHost />
</template>
