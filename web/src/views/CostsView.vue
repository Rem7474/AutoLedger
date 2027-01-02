<script setup lang="ts">
import PageAddButton from '@/components/PageAddButton.vue'
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ChartColumn, ChevronRight, List, Paperclip, Wallet } from '@/icons'
import PageHeader from '@/components/PageHeader.vue'
import TabBar, { type TabItem } from '@/components/TabBar.vue'
import PeriodBar from '@/components/period/PeriodBar.vue'
import CostEntryRow from '@/components/costs/CostEntryRow.vue'
import PeriodCostPerDistance from '@/components/costs/PeriodCostPerDistance.vue'
import RecurringExpensesCard from '@/components/costs/RecurringExpensesCard.vue'
import SwipeToDelete from '@/components/SwipeToDelete.vue'
import TollModal from '@/components/expenses/TollModal.vue'
import TollInvoiceModal from '@/components/expenses/TollInvoiceModal.vue'
import TollInvoicesCard from '@/components/expenses/TollInvoicesCard.vue'
import MaintenanceModal from '@/components/expenses/MaintenanceModal.vue'
import ChargeModal from '@/components/expenses/ChargeModal.vue'
import FuelFillUpModal from '@/components/manual/FuelFillUpModal.vue'
import MonthlyCostChart from '@/components/dashboard/MonthlyCostChart.vue'
import CostBreakdownShares from '@/components/dashboard/CostBreakdownShares.vue'
import TagBreakdown from '@/components/dashboard/TagBreakdown.vue'
import TcoDetailsList from '@/components/dashboard/TcoDetailsList.vue'
import { usePreferencesStore } from '@/stores/preferences'
import { useQuickAddStore } from '@/stores/quickAdd'
import MileageCostChart from '@/components/dashboard/MileageCostChart.vue'
import MonthDetailModal from '@/components/dashboard/MonthDetailModal.vue'
import DocumentPreviewModal from '@/components/expenses/DocumentPreviewModal.vue'
import DocumentsPanel from '@/components/expenses/DocumentsPanel.vue'
import UploadDocumentModal from '@/components/expenses/UploadDocumentModal.vue'
import EmptyState from '@/components/EmptyState.vue'
import InfiniteSentinel from '@/components/InfiniteSentinel.vue'
import MonthSection from '@/components/MonthSection.vue'
import ListSkeleton from '@/components/ListSkeleton.vue'
import LoadError from '@/components/LoadError.vue'
import { useVehicleStore } from '@/stores/vehicle'
import { api, type CostEntriesResponse, type ExpenseDocumentHeader } from '@/services/api'
import { usePeriod } from '@/composables/usePeriod'
import { useVehicleResource } from '@/composables/useVehicleResource'
import { useInfiniteList } from '@/composables/useInfiniteList'
import { useRefreshHandler } from '@/composables/usePullToRefresh'
import type { AddKind } from '@/utils/quickAdd'
import { useCostEntryActions } from '@/composables/useCostEntryActions'
import { useDocumentPreview } from '@/composables/useDocumentPreview'
import { useConfirm } from '@/composables/useConfirm'
import { deleteWithUndo } from '@/composables/useUndoableDelete'
import { COST_FILTERS, amountValue, categoriesOfFilter, entryKey, entryTarget, isCostFilterKey, type CostFilterKey } from '@/utils/costEntries'
import { defaultCategoryForFilter, recurringForFilter } from '@/utils/recurringExpenses'
import { costsTabQuery, parseCostsTab, type CostsTab } from '@/utils/costsTab'
import { dayLabel, groupByDay, groupDaysByMonth, monthHeader } from '@/utils/dayGroups'
import { dayKey } from '@/utils/dates'
import { filterMonthsByPeriod, isRoundedToMonths } from '@/utils/period'
import { realCostOver } from '@/utils/realCost'
import { THEME_STYLES } from '@/utils/themes'
import { UNKNOWN_AMOUNT, formatAmount } from '@/currency'
import { distanceUnit, perDistance } from '@/units'
import { intlLocale, t } from '@/i18n'

// The journal of what the active vehicle cost over the period, under the figures of that period. The figures are
// those of the lines the filters keep, so a filter changes both.
const PAGE_SIZE = 15
const vehicleStore = useVehicleStore()
const quickAdd = useQuickAddStore()
const route = useRoute()
const router = useRouter()
const { period, bounds, label: periodLabel, rounded, canPrevious, canNext, set: setPeriod, step: stepPeriod } = usePeriod()

const filter = ref<CostFilterKey>(isCostFilterKey(route.query.theme) ? route.query.theme : 'all')
const currency = computed(() => vehicleStore.currency)

// The totals come with the first page; a read that was overtaken by a newer filter or period must not set them
const summary = ref<CostEntriesResponse | null>(null)
const summaryPeriod = ref(period.value)
const readKey = () => `${vehicleStore.activeVehicle?.id}|${bounds.value.from}|${bounds.value.to}|${filter.value}`

async function readPage(page: number) {
  const vehicle = vehicleStore.activeVehicle
  if (!vehicle) return { items: [], total: 0 }
  const key = readKey()
  const asked = period.value
  const res = await api.getCostEntries(vehicle.id, {
    from: bounds.value.from,
    to: bounds.value.to,
    categories: categoriesOfFilter(filter.value),
    limit: PAGE_SIZE,
    offset: (page - 1) * PAGE_SIZE,
  })
  if (page === 1 && key === readKey()) {
    summary.value = res
    summaryPeriod.value = asked
  }
  return { items: res.entries.map((e) => ({ ...e, id: entryKey(e) })), total: res.count }
}
const { items, total, loading, loadingMore, error, moreError, hasMore, load, loadMore } = useInfiniteList(readPage)

// The chip of the filter in use is brought into view: the row scrolls sideways and the filter may come from the address
const chips = ref<HTMLElement | null>(null)
async function showActiveChip() {
  await nextTick()
  chips.value?.querySelector<HTMLElement>('[aria-pressed="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'center' })
}
onMounted(() => {
  void load()
  void showActiveChip()
})
// The figures of another vehicle never stay on screen
watch(() => vehicleStore.activeVehicle?.id, () => (summary.value = null))
watch([() => vehicleStore.activeVehicle?.id, () => bounds.value.from, () => bounds.value.to, filter], () => void load())
watch(filter, (key) => {
  void showActiveChip()
  void router.replace({ query: { ...route.query, theme: key === 'all' ? undefined : key } })
})
useRefreshHandler(() => Promise.all([load(true), loadTco(true)]))

// A line opens its record, and a swipe deletes it with a way back: the line leaves the page at once and returns if the
// deletion is taken back or refused
// An invoice's delete waits for its Undo: the card shows the month without it meanwhile
const invoiceSync = ref(0)
const hiddenInvoiceMonths = ref<string[]>([])
const removed = new Map<string, { row: (typeof items.value)[number]; index: number }>()
const actions = useCostEntryActions({
  hide: (id) => {
    const index = items.value.findIndex((e) => e.id === id)
    if (index < 0) return
    removed.set(id, { row: items.value[index], index })
    items.value = items.value.filter((e) => e.id !== id)
  },
  restore: (id) => {
    const gone = removed.get(id)
    removed.delete(id)
    if (!gone || items.value.some((e) => e.id === id)) return
    const next = [...items.value]
    next.splice(Math.min(gone.index, next.length), 0, gone.row)
    items.value = next
  },
  reload: () => {
    invoiceSync.value++
    hiddenInvoiceMonths.value = []
    void loadTco(true)
    return load(true)
  },
  hideInvoiceMonth: (m) => (hiddenInvoiceMonths.value = [...hiddenInvoiceMonths.value, m]),
  restoreInvoiceMonth: (m) => (hiddenInvoiceMonths.value = hiddenInvoiceMonths.value.filter((x) => x !== m)),
})
const { showTollInvoice, invoiceRow, openInvoice, removeInvoice, showToll, showMaintenance, showCharge, showFuel, removeOpenedFuel, removeOpenedCharge, editing, documents, maintenanceExpenses, onDocumentAdded } = actions

const allMaintenance = ref<any[]>([])
async function loadRecurring() {
  const vehicle = vehicleStore.activeVehicle
  if (!vehicle) return
  try {
    const res = await api.getMaintenance(vehicle.id)
    if (vehicle.id === vehicleStore.activeVehicle?.id) allMaintenance.value = res ?? []
  } catch {
    // Non-blocking: journal remains usable even if recurring list fails
  }
}
const recurringItems = computed(() => recurringForFilter(allMaintenance.value, filter.value))
const defaultMaintCategory = computed(() => defaultCategoryForFilter(filter.value))

// The line of the "+" the same choice stands for
const plusKind = computed<AddKind>(() => {
  if (filter.value === 'all' || filter.value === 'tolls') return 'EXPENSE'
  if (filter.value === 'energy') return vehicleStore.capabilities.charges ? 'CHARGE' : 'FUEL'
  return 'MAINTENANCE'
})

function addForActiveFilter() {
  if (filter.value === 'all') {
    quickAdd.open('EXPENSE')
    return
  }
  if (filter.value === 'tolls') {
    actions.addToll()
    return
  }
  if (filter.value === 'energy') {
    if (vehicleStore.capabilities.charges) actions.addCharge()
    else if (vehicleStore.capabilities.refuels) actions.addFuel()
    return
  }
  void actions.addMaintenance()
}

function onMaintenanceSaved() {
  void load(true)
  void loadRecurring()
}
// An invoice saved changes the journal (its line) and the card (its gap)
function onInvoiceSaved() {
  invoiceSync.value++
  void load(true)
}
// The quick entry sheet sends a maintenance entry here: the form opens on arrival and the parameter is dropped
watch(
  () => [route.query.add, vehicleStore.canEdit] as const,
  async ([add, canEdit]) => {
    if (add !== 'maintenance') return
    const { add: _drop, ...rest } = route.query
    // The address is clean before the form takes its history entry, so that Back does not come back to `add`
    await router.replace({ query: rest })
    if (canEdit) await nextTick(actions.addMaintenance)
  },
  { immediate: true },
)
const { previewDoc, loadingDocId, closeDocPreview, viewOrDownloadDocument } = useDocumentPreview(() => vehicleStore.activeVehicle?.id)
const { showAlert } = useConfirm()

// Receipts & invoices attached to this vehicle's costs (loaded on demand for the Receipts tab)
const receipts = ref<ExpenseDocumentHeader[]>([])
const loadingReceipts = ref(false)
const showUploadDocModal = ref(false)
async function loadReceipts(silent = false) {
  const vehicle = vehicleStore.activeVehicle
  if (!vehicle) return
  if (!silent) loadingReceipts.value = true
  try {
    const res = await api.getDocuments(vehicle.id)
    if (vehicle.id === vehicleStore.activeVehicle?.id) receipts.value = res
  } catch (err) {
    console.error('Failed to load receipts', err)
  } finally {
    loadingReceipts.value = false
  }
}
function handleReceiptUploaded(doc: ExpenseDocumentHeader) {
  receipts.value.unshift(doc)
  onDocumentAdded(doc)
}
function handleDeleteReceipt(doc: ExpenseDocumentHeader) {
  const vehicleId = vehicleStore.activeVehicle?.id
  if (!vehicleId) return
  const index = receipts.value.findIndex((d) => d.id === doc.id)
  if (index < 0) return
  deleteWithUndo({
    message: t('expenses.expensesView.receiptDeleted'),
    hide: () => {
      receipts.value = receipts.value.filter((d) => d.id !== doc.id)
    },
    restore: () => {
      if (receipts.value.some((d) => d.id === doc.id)) return
      const next = [...receipts.value]
      next.splice(Math.min(index, next.length), 0, doc)
      receipts.value = next
    },
    commit: () => api.deleteDocument(vehicleId, doc.id),
    onError: (err) => void showAlert(t('common.errorWithMessage', { message: (err as Error)?.message ?? '' }), t('shell.confirm.error'), 'danger'),
  })
}
// The charts of the whole cost, month by month: they come from the cost engine, like the figures of the home page, and
// follow the period; a bar opens the figures of its month
const prefs = usePreferencesStore()
const { data: tco, error: tcoError, load: loadTco } = useVehicleResource<any | null>(() => null, (vehicleId) => api.getTCO(vehicleId))
const monthlyCosts = computed(() => (tco.value ? tco.value.monthly_costs || [] : null))
const periodMonths = computed(() => filterMonthsByPeriod(monthlyCosts.value ?? [], period.value))
const selectedMonth = ref<any | null>(null)
onMounted(() => {
  void loadTco()
  void loadRecurring()
})
watch([() => vehicleStore.activeVehicle?.id, () => vehicleStore.lastSyncTimestamp], () => {
  void loadTco(true)
  void loadRecurring()
})

const currentOdometer = computed(() => vehicleStore.activeVehicle?.current_odometer || 0)
const swipeable = (e: { source: string; source_id: string }) => vehicleStore.canEdit && entryTarget(e).type === 'edit'

// The lines under their month, each month under its days. A month's subtotal is shown once the month is complete: the
// newest month still lists only what is loaded while there are more pages, and the oldest month is complete once nothing
// older follows.
const months = computed(() => {
  const today = dayKey()
  const labels = { today: t('costs.list.today'), yesterday: t('costs.list.yesterday') }
  const format = (date: Date, withYear: boolean) =>
    date.toLocaleDateString(intlLocale(), { weekday: 'long', day: 'numeric', month: 'long', ...(withYear ? { year: 'numeric' } : {}) })
  const monthFormat = (date: Date, withYear: boolean) => date.toLocaleDateString(intlLocale(), { month: 'long', ...(withYear ? { year: 'numeric' } : {}) })
  const days = groupByDay(items.value, (e) => e.date).map((g) => ({ ...g, label: dayLabel(g.day, today, labels, format) }))
  const grouped = groupDaysByMonth(days)
  return grouped.map((m, i) => {
    const complete = !(hasMore.value && i === grouped.length - 1)
    const subtotal = m.days.reduce((sum, d) => sum + d.items.reduce((s, e) => s + amountValue(e.amount), 0), 0)
    return { ...m, label: monthHeader(m.month, today, monthFormat), subtotal: complete ? subtotal : null }
  })
})

// The headline is the net of what the passengers paid when the whole cost is listed; under a filter the lines are
// not the whole cost, so it is what was paid for that theme
const paid = computed(() => amountValue(summary.value?.paid_total))
const received = computed(() => amountValue(summary.value?.carpool_received))
// The cost engine counts by whole months and for the whole cost: under a theme, or over a part of a month, the headline
// is the sum of the lines alone and there is no cost per km
const byMonth = computed(() => filter.value === 'all' && !isRoundedToMonths(summaryPeriod.value))
const real = computed(() => (byMonth.value && monthlyCosts.value ? realCostOver(filterMonthsByPeriod(monthlyCosts.value, summaryPeriod.value)) : null))
// The estimated energy is part of what the vehicle cost but has no line
const estimated = computed(() => real.value?.estimatedEnergy ?? 0)
const headline = computed(() => (filter.value === 'all' ? amountValue(summary.value?.net_total) + estimated.value : paid.value))
// The figure is shown once: it waits for its two sources rather than change under the eyes
const headlineReady = computed(() => (summary.value !== null || error.value !== null) && (!byMonth.value || monthlyCosts.value !== null || tcoError.value !== null))
const perKm = computed(() => real.value?.perKm ?? null)
const headlineLabel = computed(() => (filter.value === 'all' ? t('costs.headline.net') : t('costs.headline.paidTheme', { theme: t(`costs.filters.${filter.value}`) })))
const showBreakdown = computed(() => filter.value === 'all' && received.value > 0)
// Journal first, charts behind Analysis (`?tab=ANALYSIS`), and receipts behind Receipts (`?tab=DOCUMENTS`).
// All three tabs stay visible and stable at the top of the page.
const requestedTab = ref<CostsTab>(parseCostsTab(route.query.tab))
const tab = computed<CostsTab>(() => requestedTab.value)
const tabs = computed<TabItem[]>(() => [
  { key: 'JOURNAL', label: t('costs.tabs.journal'), icon: List },
  { key: 'ANALYSIS', label: t('costs.tabs.analysis'), icon: ChartColumn },
  { key: 'DOCUMENTS', label: t('expenses.expensesView.receipts'), icon: Paperclip },
])
watch(
  [tab, () => vehicleStore.activeVehicle?.id],
  ([active]) => {
    if (active === 'DOCUMENTS') void loadReceipts()
  },
  { immediate: true },
)
function switchTab(next: CostsTab) {
  requestedTab.value = next
  void router.replace({ query: costsTabQuery(route.query, next) })
}
// The address changed under the page (Back, a link): the tab follows it
watch(
  () => route.query.tab,
  (value) => {
    requestedTab.value = parseCostsTab(value)
  },
)
const filterTheme = (key: CostFilterKey) => COST_FILTERS.find((f) => f.key === key)?.theme ?? null
const chipClass = (key: CostFilterKey) => {
  if (filter.value === key) return 'border-rose-500 bg-rose-600 text-white'
  return 'border-slate-700 bg-slate-800 text-slate-200'
}
</script>

<template>
  <!-- A phone keeps the journal close under the tabs, so that rows show without a scroll -->
  <div v-if="vehicleStore.activeVehicle" :class="tab === 'JOURNAL' ? 'space-y-3 md:space-y-6' : 'space-y-6'">
    <div class="space-y-4 md:space-y-6">
      <PageHeader :title="$t('costs.title')" :icon="Wallet">
        {{ $t('costs.subtitle') }}
        <template v-if="vehicleStore.canEdit" #actions>
          <PageAddButton v-if="tab === 'DOCUMENTS'" :label="$t('expenses.expensesView.addAReceipt')" @click="showUploadDocModal = true" />
          <PageAddButton v-else data-testid="costs-add-btn" :label="$t('costs.addExpense')" :plus-label="filter === 'all' ? null : undefined" :kind="plusKind" @click="addForActiveFilter" />
        </template>
      </PageHeader>

      <TabBar :model-value="tab" :tabs="tabs" :label="$t('costs.tabsLabel')" id-prefix="costs-tab" @update:model-value="switchTab($event as CostsTab)" />
    </div>

    <!-- The bar of a phone is fixed to the screen: its wrapper takes no place in the page there -->
    <div v-if="tab !== 'DOCUMENTS'" class="max-md:contents md:sticky md:top-[4.25rem] md:z-30 md:bg-slate-950/90 md:py-2 md:backdrop-blur-md">
      <PeriodBar :period="period" :label="periodLabel" :rounded="rounded" :can-previous="canPrevious" :can-next="canNext" @step="stepPeriod" @pick="setPeriod" />
    </div>

    <DocumentsPanel
      v-if="tab === 'DOCUMENTS'"
      :documents="receipts"
      :loading="loadingReceipts"
      :loading-doc-id="loadingDocId"
      @upload="showUploadDocModal = true"
      @delete="handleDeleteReceipt"
      @view-document="viewOrDownloadDocument"
    />

    <!-- Analysis: the month-by-month charts for the whole cost -->
    <template v-else-if="tab === 'ANALYSIS'">
      <LoadError v-if="monthlyCosts === null && tcoError !== null" :message="tcoError" @retry="loadTco()" />
      <ListSkeleton v-else-if="monthlyCosts === null" :rows="3" />
      <p v-else-if="monthlyCosts.length === 0" class="px-1 py-6 text-center text-sm text-slate-400">{{ $t('costs.analysisEmpty') }}</p>
      <template v-else>
        <PeriodCostPerDistance :months="periodMonths" :currency="currency" />
        <MonthlyCostChart :monthly-costs="monthlyCosts" card @open-month="selectedMonth = $event" />
        <CostBreakdownShares :tco="tco" />
        <MileageCostChart :monthly-costs="monthlyCosts" @open-month="selectedMonth = $event" />
        <!-- Shows itself only once a drive carries a tag -->
        <TagBreakdown v-if="prefs.proPersoEnabled" :tco="tco" />
        <section v-if="tco" class="card p-4 space-y-3" aria-labelledby="costs-tco-title">
          <div>
            <h3 id="costs-tco-title" class="text-sm font-bold text-white">{{ $t('costs.tcoSection.title') }}</h3>
            <p class="text-xs text-slate-400">{{ $t('costs.tcoSection.subtitle') }}</p>
          </div>
          <TcoDetailsList :tco="tco" />
        </section>
      </template>
    </template>

    <div v-else class="space-y-2 md:space-y-6">
      <!-- The figures of the lines kept by the filter -->
      <div class="card px-4 py-2.5 md:py-4" data-testid="costs-headline">
        <div class="space-y-0.5 md:space-y-1">
          <p class="text-xs font-semibold text-slate-400">{{ headlineLabel }}</p>
          <div class="flex flex-wrap items-baseline-last justify-between gap-x-3 gap-y-1 md:items-baseline max-md:not-last:mb-1.5">
            <p v-if="headlineReady" class="text-[min(1.875rem,12.5vw)] leading-none font-extrabold tabular-nums text-hero md:leading-[1.2]" data-testid="costs-total">{{ summary ? formatAmount(headline, currency) : UNKNOWN_AMOUNT }}</p>
            <p v-else class="h-9 w-36 animate-pulse rounded-lg bg-slate-800" aria-hidden="true"></p>
            <p v-if="headlineReady && perKm !== null" class="shrink-0 text-right text-sm font-semibold tabular-nums text-white" data-testid="costs-per-km">
              <span class="block text-xs font-normal text-slate-400">{{ $t('dashboard.year.perKm', { unit: distanceUnit() }) }}</span>
              {{ $t('costs.headline.perKm', { value: formatAmount(perDistance(perKm), currency, 3), unit: distanceUnit() }) }}
            </p>
          </div>
          <p v-if="showBreakdown" class="text-xs tabular-nums text-slate-400">
            {{ $t('costs.headline.paidLine', { amount: formatAmount(paid + estimated, currency) }) }} · {{ $t('costs.headline.receivedLine', { amount: formatAmount(received, currency) }) }}
          </p>
          <p v-if="headlineReady && estimated > 0" class="text-xs tabular-nums text-slate-400">{{ $t('dashboard.breakdown.energyNote', { amount: formatAmount(estimated, currency) }) }}</p>
          <p v-if="headlineReady && perKm !== null && !real?.depreciationKnown" class="text-xs text-slate-400" data-testid="costs-no-depreciation">
            {{ $t('dashboard.year.depreciationMissing', { unit: distanceUnit() }) }}
            <router-link to="/vehicle" class="tap-text font-semibold text-slate-100 underline">{{ $t('dashboard.tcoMetricsGrid.depreciationMissingAction') }}</router-link>
          </p>
        </div>
      </div>

      <!-- The theme chips for the journal -->
      <div ref="chips" class="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="group" :aria-label="$t('costs.filtersLabel')">
        <div class="flex w-max gap-2">
          <button
            v-for="f in COST_FILTERS"
            :key="f.key"
            type="button"
            class="tap-text inline-flex items-center gap-1.5 rounded-full border px-3 text-sm font-semibold"
            :class="chipClass(f.key)"
            :aria-pressed="filter === f.key"
            :data-testid="`costs-filter-${f.key}`"
            @click="filter = f.key"
          >
            <component :is="f.icon" v-if="f.icon" class="size-4" :class="filter === f.key ? 'text-white' : THEME_STYLES[filterTheme(f.key) ?? 'other'].text" aria-hidden="true" />
            {{ $t(`costs.filters.${f.key}`) }}
          </button>
        </div>
      </div>

      <router-link
        v-if="filter === 'energy'"
        to="/energy"
        class="card flex items-center justify-between gap-3 px-4 py-3"
        data-testid="costs-energy-hub-link"
      >
        <span class="min-w-0">
          <span class="block text-sm font-semibold text-white">{{ $t('costs.energyHub.title') }}</span>
          <span class="block text-xs text-slate-400">{{ $t('costs.energyHub.hint') }}</span>
        </span>
        <ChevronRight class="size-5 shrink-0 text-slate-400" aria-hidden="true" />
      </router-link>
      <router-link
        v-if="filter === 'maintenance'"
        to="/maintenance"
        class="card flex items-center justify-between gap-3 px-4 py-3"
        data-testid="costs-maintenance-hub-link"
      >
        <span class="min-w-0">
          <span class="block text-sm font-semibold text-white">{{ $t('costs.maintenanceHub.title') }}</span>
          <span class="block text-xs text-slate-400">{{ $t('costs.maintenanceHub.hint') }}</span>
        </span>
        <ChevronRight class="size-5 shrink-0 text-slate-400" aria-hidden="true" />
      </router-link>
      <TollInvoicesCard
        v-if="filter === 'tolls'"
        :vehicle-id="vehicleStore.activeVehicle.id"
        :currency="currency"
        :can-edit="vehicleStore.canEdit"
        :sync-key="invoiceSync"
        :hidden-months="hiddenInvoiceMonths"
        @edit="openInvoice"
      />
      <RecurringExpensesCard
        v-if="recurringItems.length"
        :items="recurringItems"
        :currency="currency"
        :can-edit="vehicleStore.canEdit"
        @edit="actions.openMaintenanceRecord"
      />
      <div v-if="loading" class="space-y-2">
        <!-- Where the month and the day of the first line go, so that the first card does not move once read -->
        <div class="animate-pulse space-y-3 px-1 pb-1 pt-3 md:hidden" aria-hidden="true">
          <div class="h-4 w-32 rounded bg-slate-800"></div>
          <div class="h-3 w-24 rounded bg-slate-800"></div>
        </div>
        <ListSkeleton :rows="6" />
      </div>
      <LoadError v-else-if="error !== null" :message="error" @retry="load()" />
      <EmptyState v-else-if="!items.length" :icon="Wallet" :title="$t('costs.empty.title')">{{ $t('costs.empty.body') }}</EmptyState>
      <div v-else class="space-y-3">
        <p v-if="hasMore" class="px-1 text-xs text-slate-400 max-md:hidden">{{ $t('costs.list.shownOf', { count: items.length, total }) }}</p>
        <MonthSection v-for="month in months" :key="month.month" :label="month.label" :subtotal="month.subtotal !== null ? formatAmount(month.subtotal, currency) : null">
          <div v-for="group in month.days" :key="group.day" class="space-y-2">
            <h3 class="px-1 text-xs md:pt-1 font-semibold text-slate-400">{{ group.label }}</h3>
            <SwipeToDelete v-for="e in group.items" :key="e.id" :disabled="!swipeable(e)" @delete="actions.remove(e, e.id)">
              <CostEntryRow :entry="e" :currency="currency" :readonly="!vehicleStore.canEdit" @open="actions.open" />
            </SwipeToDelete>
          </div>
        </MonthSection>
        <!-- On a phone the count sits with the loader: above the list it would push the lines down -->
        <p v-if="hasMore" class="px-1 text-center text-xs text-slate-400 md:hidden">{{ $t('costs.list.shownOf', { count: items.length, total }) }}</p>
        <InfiniteSentinel v-if="hasMore" :loading="loadingMore" :error="moreError" :label="$t('costs.list.loadMore')" @more="loadMore" />
        <p v-if="filter === 'all'" class="px-1 text-xs text-slate-400">{{ $t('costs.estimateNote') }}</p>
      </div>
    </div>

    <TollInvoiceModal v-model:open="showTollInvoice" :vehicle-id="vehicleStore.activeVehicle.id" :row="invoiceRow" :currency="currency" :can-edit="vehicleStore.canEdit" @saved="onInvoiceSaved" @delete="removeInvoice" />
    <TollModal v-model:open="showToll" :vehicle-id="vehicleStore.activeVehicle.id" :editing="editing" :documents="documents" @saved="load(true)" @document-added="onDocumentAdded" @view-document="viewOrDownloadDocument" />
    <MaintenanceModal
      v-model:open="showMaintenance"
      :vehicle-id="vehicleStore.activeVehicle.id"
      :editing="editing"
      :documents="documents"
      :maintenance-expenses="maintenanceExpenses"
      :current-odometer="currentOdometer"
      :default-category="defaultMaintCategory"
      @saved="onMaintenanceSaved"
      @document-added="onDocumentAdded"
      @view-document="viewOrDownloadDocument"
    />
    <ChargeModal v-model:open="showCharge" :vehicle-id="vehicleStore.activeVehicle.id" :editing="editing" :documents="documents" :current-odometer="currentOdometer" @saved="load(true)" @delete="removeOpenedCharge" @document-added="onDocumentAdded" @view-document="viewOrDownloadDocument" />
    <FuelFillUpModal v-model:open="showFuel" :vehicle-id="vehicleStore.activeVehicle.id" :editing="editing" :can-edit="vehicleStore.canEdit" @saved="load(true)" @delete="removeOpenedFuel" />
    <MonthDetailModal v-model:month="selectedMonth" :monthly-costs="monthlyCosts || []" />
    <DocumentPreviewModal :preview-doc="previewDoc" @close="closeDocPreview" />
    <UploadDocumentModal v-model:open="showUploadDocModal" :vehicle-id="vehicleStore.activeVehicle.id" @uploaded="handleReceiptUploaded" />
  </div>
</template>
