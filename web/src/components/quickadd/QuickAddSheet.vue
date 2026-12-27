<script setup lang="ts">
import { t } from '@/i18n'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { BatteryCharging, CheckCircle2, ChevronLeft, ChevronRight, Coins, Fuel, Gauge, Plus, Receipt, Route, Wrench, X } from '@/icons'
import { api } from '@/services/api'
import { useAuthStore } from '@/stores/auth'
import { useOfflineStore } from '@/stores/offline'
import { useQuickAddStore } from '@/stores/quickAdd'
import { useVehicleStore } from '@/stores/vehicle'
import { addKindForRoute, addKinds, type AddKind, type PendingCharge, type QuickKind } from '@/utils/quickAdd'
import QuickChargeForm from './QuickChargeForm.vue'
import QuickExpenseForm from './QuickExpenseForm.vue'
import QuickFuelForm from './QuickFuelForm.vue'
import QuickOdometerForm from './QuickOdometerForm.vue'
import QuickPendingCosts from './QuickPendingCosts.vue'
import { useEscapeToClose } from '@/composables/useEscapeToClose'
import SheetGrabber from '@/components/SheetGrabber.vue'
import { currentPageAdd } from '@/utils/pageAdd'
import { currentRefresh } from '@/utils/refreshRegistry'
import { useQuickAddLeave } from '@/composables/useQuickAddLeave'
import { useSheetSwipe } from '@/composables/useSheetSwipe'

const route = useRoute()
const router = useRouter()
const authStore = useAuthStore()
const vehicleStore = useVehicleStore()
const offlineStore = useOfflineStore()
const quickAdd = useQuickAddStore()
const leaveFor = useQuickAddLeave()

const PENDING_LIMIT = 5

const pending = ref<PendingCharge[]>([])
const pendingTotal = ref(0)

const vehicle = computed(() => vehicleStore.activeVehicle)

const LINES: Record<AddKind, { label: string; icon: typeof Plus }> = {
  CHARGE: { label: 'quickadd.quickAddSheet.charge', icon: BatteryCharging },
  FUEL: { label: 'quickadd.quickAddSheet.fuel', icon: Fuel },
  EXPENSE: { label: 'quickadd.quickAddSheet.expense', icon: Receipt },
  DRIVE: { label: 'quickadd.quickAddSheet.drive', icon: Route },
  ODOMETER: { label: 'quickadd.quickAddSheet.odometer', icon: Gauge },
  MAINTENANCE: { label: 'quickadd.quickAddSheet.maintenance', icon: Wrench },
  PENDING: { label: 'quickadd.quickAddSheet.pending', icon: Coins },
}
// The entries with a form in this sheet; the others open the form of their page
const QUICK_KINDS: AddKind[] = ['CHARGE', 'FUEL', 'EXPENSE', 'ODOMETER', 'PENDING']

const kinds = computed(() =>
  addKinds(vehicleStore.capabilities, pendingTotal.value, currentPageAdd.value?.kind ?? addKindForRoute(route.name, vehicleStore.capabilities)),
)
// An action of the page that is no line of the list (a tire set, a reminder) comes above it
const ownAction = computed(() => (currentPageAdd.value && !currentPageAdd.value.kind ? currentPageAdd.value : null))

// The form on screen, null for the list. A form opened on its own has no list to go back to.
const activeKind = ref<QuickKind | null>(null)
const fromList = ref(false)
// The page's own form for the same entry, with every field
const fullForm = computed(() => (activeKind.value && currentPageAdd.value?.kind === activeKind.value ? currentPageAdd.value : null))

// Recharges TeslaMate waiting for a cost: loaded ahead of time so the sheet opens on the right tab.
async function loadPending() {
  if (!vehicle.value || !vehicleStore.capabilities.charges || !vehicleStore.canEdit || !offlineStore.isOnline) return
  try {
    const res = await api.getCharges(vehicle.value.id, { missingCost: true, limit: PENDING_LIMIT })
    pending.value = (res.charges || []).filter((c) => !c.is_manual)
    pendingTotal.value = res.charges_without_cost || 0
  } catch {
    // Offline or transient error: keep what is known, the sheet stays usable without this list
  }
}

watch(
  [() => vehicle.value?.id, () => vehicleStore.lastSyncTimestamp],
  ([id], [prevId] = [undefined, undefined]) => {
    if (id !== prevId) {
      pending.value = []
      pendingTotal.value = 0
    }
    void loadPending()
  },
  { immediate: true },
)

// Where focus goes back to when the sheet closes.
let previouslyFocused: HTMLElement | null = null
const panel = ref<HTMLElement | null>(null)

watch(() => quickAdd.isOpen, async (open) => {
  if (open) {
    previouslyFocused = document.activeElement as HTMLElement | null
    const wanted = quickAdd.requestedKind
    activeKind.value = wanted && kinds.value.includes(wanted) ? wanted : null
    fromList.value = activeKind.value === null
    void loadPending()
    await nextTick()
    if (activeKind.value === null) focusList()
    trackViewport()
  } else {
    untrackViewport()
    previouslyFocused?.focus?.()
    previouslyFocused = null
  }
})

// A vehicle without edit rights, or none at all, has nothing to enter.
watch(() => vehicleStore.canEdit && !!vehicle.value, (ok) => {
  if (!ok && quickAdd.isOpen) quickAdd.close()
})

// Only a page change closes it: dropping ?quick= from the URL must not.
watch(() => route.path, () => {
  if (quickAdd.isOpen) quickAdd.close()
})

// PWA shortcuts open the sheet through ?quick=<kind>; the parameter is then dropped from the URL.
function kindFromQuery(value: string): QuickKind | null {
  if (value === 'expense') return 'EXPENSE'
  if (value === 'charge') return 'CHARGE'
  if (value === 'fuel') return 'FUEL'
  if (value === 'odometer') return 'ODOMETER'
  return null
}

watch(
  () => [route.query.quick, vehicleStore.isInitialized, authStore.isAuthenticated] as const,
  ([quick, ready, authed]) => {
    if (typeof quick !== 'string' || !ready || !authed) return
    const rest = { ...route.query }
    delete rest.quick
    router.replace({ query: rest })
    if (vehicle.value && vehicleStore.canEdit) quickAdd.open(kindFromQuery(quick))
  },
  { immediate: true },
)

// Confirmation shown once the sheet is closed. An entry stored for later is announced by the offline banner of
// the top bar, so only saved entries get a toast.
const toast = ref<string | null>(null)
let toastTimer: ReturnType<typeof setTimeout> | undefined

function showToast(message: string) {
  toast.value = message
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => (toast.value = null), 3500)
}

function onSaved(result: { queued: boolean; message: string }) {
  quickAdd.close()
  if (result.queued) return
  showToast(t('quickadd.quickAddSheet.saved', { message: result.message }))
  void refreshPage()
}

// The odometer of the top bar, then the page behind the sheet, which may list what was just saved
async function refreshPage() {
  await vehicleStore.fetchVehicles()
  await currentRefresh()?.()
}

function onCompleted(result: { id: string; queued: boolean; message: string }) {
  pending.value = pending.value.filter((c) => c.id !== result.id)
  pendingTotal.value = Math.max(0, pendingTotal.value - 1)
  if (!result.queued) {
    showToast(result.message)
    void refreshPage()
  }
  // Nothing left to complete: the task is done
  if (pendingTotal.value === 0) quickAdd.close()
}

function focusList() {
  panel.value?.querySelector<HTMLElement>('[data-add-line]')?.focus({ preventScroll: true })
}

async function backToList() {
  activeKind.value = null
  await nextTick()
  focusList()
}

async function choose(kind: AddKind) {
  if (QUICK_KINDS.includes(kind)) {
    activeKind.value = kind as QuickKind
    return
  }
  if (currentPageAdd.value?.kind === kind) return runPageAdd()
  await leaveFor(kind === 'DRIVE' ? { path: '/drives', query: { add: 'drive' } } : { path: '/costs', query: { theme: 'maintenance', add: 'maintenance' } })
}

// The page's own form replaces the sheet once this one is closed
async function runPageAdd() {
  const action = currentPageAdd.value
  quickAdd.close()
  await nextTick()
  action?.run()
}

// The on-screen keyboard does not shrink the layout viewport on iOS: the sheet is lifted by the covered height.
const keyboardOffset = ref(0)
const visibleHeight = ref<number | null>(null)

function syncViewport() {
  const vv = window.visualViewport
  if (!vv) return
  keyboardOffset.value = Math.max(0, window.innerHeight - vv.height - vv.offsetTop)
  visibleHeight.value = vv.height
}

function trackViewport() {
  window.visualViewport?.addEventListener('resize', syncViewport)
  window.visualViewport?.addEventListener('scroll', syncViewport)
  syncViewport()
}

function untrackViewport() {
  window.visualViewport?.removeEventListener('resize', syncViewport)
  window.visualViewport?.removeEventListener('scroll', syncViewport)
  keyboardOffset.value = 0
  visibleHeight.value = null
}

const panelStyle = computed(() => ({
  bottom: `${keyboardOffset.value}px`,
  maxHeight: visibleHeight.value ? `${Math.floor(visibleHeight.value * 0.94)}px` : '92dvh',
}))

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

function onKeydown(event: KeyboardEvent) {
  if (!quickAdd.isOpen) return
  if (event.key !== 'Tab' || !panel.value) return
  const items = Array.from(panel.value.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null)
  if (items.length === 0) return
  const first = items[0]
  const last = items[items.length - 1]
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

useEscapeToClose(() => quickAdd.isOpen, () => quickAdd.close())
// The sheet is a bottom sheet below the md breakpoint
useSheetSwipe(panel, () => quickAdd.close(), 767)

onMounted(() => document.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown)
  untrackViewport()
  clearTimeout(toastTimer)
})
</script>

<template>
  <div
    v-if="quickAdd.isOpen && vehicle"
    class="fixed inset-0 z-[70] flex items-end justify-center bg-black/70 md:items-center md:p-4"
    @click.self="quickAdd.close()"
  >
    <div v-dialog
      ref="panel"
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-add-title"
      class="fixed inset-x-0 flex w-full flex-col overflow-hidden rounded-t-3xl border border-slate-800 bg-slate-900 shadow-2xl md:static md:max-h-[85dvh] md:max-w-md md:rounded-2xl"
      :style="panelStyle"
    >
      <SheetGrabber class="pt-2 md:hidden" />
      <div class="flex shrink-0 items-center justify-between gap-2 px-4 pt-2">
        <button v-if="activeKind && fromList" type="button" class="-ml-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-300 hover:bg-slate-800 hover:text-white" :aria-label="$t('quickadd.quickAddSheet.back')" @click="backToList">
          <ChevronLeft class="h-5 w-5" aria-hidden="true" />
        </button>
        <div class="min-w-0 flex-1">
          <h2 id="quick-add-title" class="text-lg font-bold text-white">{{ $t(activeKind ? LINES[activeKind].label : 'quickadd.quickAddSheet.quickAdd') }}</h2>
          <p class="truncate text-xs text-slate-400">{{ vehicle.name }}</p>
        </div>
        <button v-if="fullForm" type="button" class="min-h-11 shrink-0 rounded-xl px-2 text-sm font-semibold text-slate-300 hover:text-white" data-testid="full-form" @click="runPageAdd">
          {{ $t('quickadd.quickAddSheet.fullForm') }}
        </button>
        <button type="button" class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-800 hover:text-white max-md:sr-only" :aria-label="$t('common.close')" @click="quickAdd.close()">
          <X class="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      <ul v-if="activeKind === null" class="min-h-0 flex-1 overflow-y-auto px-2 pt-2 pb-[calc(1rem+env(safe-area-inset-bottom))]" data-testid="add-list">
        <li v-if="ownAction">
          <button type="button" class="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-base font-medium text-white hover:bg-slate-800 active:bg-slate-800" data-add-line data-testid="page-add" @click="runPageAdd">
            <Plus class="h-5 w-5 shrink-0 text-slate-400" aria-hidden="true" />
            <span class="min-w-0 flex-1">{{ ownAction.label }}</span>
            <ChevronRight class="h-5 w-5 shrink-0 text-slate-500" aria-hidden="true" />
          </button>
        </li>
        <li v-for="kind in kinds" :key="kind">
          <button type="button" class="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-base font-medium text-white hover:bg-slate-800 active:bg-slate-800" data-add-line :data-testid="`add-${kind}`" @click="choose(kind)">
            <component :is="LINES[kind].icon" class="h-5 w-5 shrink-0 text-slate-400" aria-hidden="true" />
            <span class="min-w-0 flex-1">{{ $t(LINES[kind].label) }}</span>
            <span v-if="kind === 'PENDING'" class="shrink-0 text-sm font-semibold tabular-nums text-warning-300">{{ pendingTotal }}</span>
            <ChevronRight class="h-5 w-5 shrink-0 text-slate-500" aria-hidden="true" />
          </button>
        </li>
      </ul>

      <div v-else class="flex min-h-0 flex-1 flex-col">
        <QuickPendingCosts
          v-if="activeKind === 'PENDING'"
          :vehicle-id="vehicle.id"
          :charges="pending"
          :total="pendingTotal"
          @completed="onCompleted"
        />
        <QuickChargeForm v-else-if="activeKind === 'CHARGE'" :vehicle="vehicle" @saved="onSaved" />
        <QuickFuelForm v-else-if="activeKind === 'FUEL'" :vehicle="vehicle" @saved="onSaved" />
        <QuickOdometerForm v-else-if="activeKind === 'ODOMETER'" :vehicle="vehicle" @saved="onSaved" />
        <QuickExpenseForm v-else-if="activeKind === 'EXPENSE'" :vehicle="vehicle" @saved="onSaved" />
      </div>
    </div>
  </div>

  <div
    v-if="toast && !quickAdd.isOpen"
    role="status"
    aria-live="polite"
    class="fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] left-1/2 z-[55] flex w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 items-center gap-2 rounded-xl border border-success-500/30 bg-slate-900 px-4 py-3 text-sm font-medium text-success-200 shadow-xl md:bottom-6"
  >
    <CheckCircle2 class="h-4 w-4 shrink-0" aria-hidden="true" />
    <span>{{ toast }}</span>
  </div>
</template>
