<script setup lang="ts">
import { t } from '@/i18n'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { CheckCircle2, ChevronRight, Plus, X } from '@/icons'
import { api } from '@/services/api'
import { useAuthStore } from '@/stores/auth'
import { useOfflineStore } from '@/stores/offline'
import { useQuickAddStore } from '@/stores/quickAdd'
import { useVehicleStore } from '@/stores/vehicle'
import type { PendingCharge, QuickKind } from '@/utils/quickAdd'
import QuickChargeForm from './QuickChargeForm.vue'
import QuickExpenseForm from './QuickExpenseForm.vue'
import QuickFuelForm from './QuickFuelForm.vue'
import QuickOdometerForm from './QuickOdometerForm.vue'
import QuickPendingCosts from './QuickPendingCosts.vue'
import { useEscapeToClose } from '@/composables/useEscapeToClose'
import TabBar, { type TabItem } from '@/components/TabBar.vue'
import SheetGrabber from '@/components/SheetGrabber.vue'
import { currentPageAdd } from '@/utils/pageAdd'
import { currentRefresh } from '@/utils/refreshRegistry'
import { useSheetSwipe } from '@/composables/useSheetSwipe'

const route = useRoute()
const router = useRouter()
const authStore = useAuthStore()
const vehicleStore = useVehicleStore()
const offlineStore = useOfflineStore()
const quickAdd = useQuickAddStore()

const PENDING_LIMIT = 5

const pending = ref<PendingCharge[]>([])
const pendingTotal = ref(0)

const vehicle = computed(() => vehicleStore.activeVehicle)

const tabs = computed<TabItem[]>(() => {
  const list: TabItem[] = []
  if (vehicleStore.capabilities.charges) {
    if (pendingTotal.value > 0) list.push({ key: 'PENDING', label: t('quickadd.quickAddSheet.tabPending') })
    list.push({ key: 'CHARGE', label: t('quickadd.quickAddSheet.tabCharge') })
  }
  if (vehicleStore.capabilities.refuels) list.push({ key: 'FUEL', label: t('quickadd.quickAddSheet.tabFuel') })
  list.push({ key: 'EXPENSE', label: t('quickadd.quickAddSheet.tabExpense') })
  list.push({ key: 'ODOMETER', label: t('quickadd.quickAddSheet.tabOdometer') })
  return list
})

const activeKind = ref<QuickKind>('CHARGE')

// Recharges TeslaMate waiting for a cost: loaded ahead of time so the sheet opens on the right tab.
async function loadPending() {
  if (!vehicle.value || !vehicleStore.capabilities.charges || !vehicleStore.canEdit || !offlineStore.isOnline) return
  try {
    const res = await api.getCharges(vehicle.value.id, { missingCost: true, limit: PENDING_LIMIT })
    pending.value = (res.charges || []).filter((c: any) => !c.is_manual)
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
    const available = tabs.value.map((t) => t.key as QuickKind)
    const fallback: QuickKind = available.includes('PENDING') ? 'PENDING' : available[0]
    activeKind.value = wanted && available.includes(wanted) ? wanted : fallback
    void loadPending()
    await nextTick()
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
      <div class="flex shrink-0 items-start justify-between gap-3 px-4 pt-2">
        <div class="min-w-0">
          <h2 id="quick-add-title" class="text-lg font-bold text-white">{{ $t('quickadd.quickAddSheet.quickAdd') }}</h2>
          <p class="truncate text-xs text-slate-400">{{ vehicle.name }}</p>
        </div>
        <button type="button" class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-800 hover:text-white max-md:sr-only" :aria-label="$t('common.close')" @click="quickAdd.close()">
          <X class="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      <!-- A phone has no add button on its pages: what the page adds comes first here -->
      <div v-if="currentPageAdd" class="shrink-0 px-4 pt-3 md:hidden">
        <button type="button" class="flex min-h-12 w-full items-center gap-3 rounded-xl bg-slate-800 px-4 text-left text-sm font-semibold text-white active:bg-slate-700" data-testid="page-add" @click="runPageAdd">
          <Plus class="h-5 w-5 shrink-0 text-rose-400" aria-hidden="true" />
          <span class="min-w-0 flex-1">{{ currentPageAdd.label }}</span>
          <ChevronRight class="h-5 w-5 shrink-0 text-slate-500" aria-hidden="true" />
        </button>
      </div>

      <TabBar class="mx-4 mt-3 shrink-0" :model-value="activeKind" :tabs="tabs" :label="$t('quickadd.quickAddSheet.entryType')" id-prefix="quick-tab" @update:model-value="activeKind = $event as QuickKind" />

      <div role="tabpanel" :aria-labelledby="`quick-tab-${activeKind}`" class="flex min-h-0 flex-1 flex-col">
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
        <QuickExpenseForm v-else :vehicle="vehicle" @saved="onSaved" />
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
