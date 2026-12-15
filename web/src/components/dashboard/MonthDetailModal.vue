<script setup lang="ts">
import KpiCard from '@/components/KpiCard.vue'
import SegmentedControl from '@/components/SegmentedControl.vue'
import CostTotalBar from '@/components/CostTotalBar.vue'
import CostItemRow from '@/components/costs/CostItemRow.vue'
import { formatPercent } from '@/utils/numbers'
import { intlLocale, t } from '@/i18n'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { Coins, Zap, Receipt, Disc, Wrench, Briefcase, ArrowRight, Activity, Shield, Users, ChevronLeft, ChevronRight, PieChart, Info, SlidersHorizontal } from '@/icons'
import { monthSwipeDirection, startsAtScreenEdge } from '@/utils/monthSwipe'
import { buildMonthBreakdown, formatMonthName, type MonthDetailMode } from '@/utils/dashboard'
import CostDonut from '@/components/costs/CostDonut.vue'
import { currencySymbol, formatAmount } from '@/currency'
import { useVehicleStore } from '@/stores/vehicle'
import ModalShell from '@/components/ModalShell.vue'
import { distanceUnit, formatDistanceValue, perDistance } from '@/units'
import { contributionCategory } from '@/utils/monthContributions'
import MonthContributions from './MonthContributions.vue'

// Cost detail of one month with a donut chart and the itemized list; ← / → move between months, Esc closes.
// The modal is open while a month is selected.
const props = defineProps<{ monthlyCosts: any[] }>()
const selectedMonth = defineModel<any | null>('month', { required: true })
const vehicleStore = useVehicleStore()
const currency = computed(() => vehicleStore.currency)

const monthDetailViewMode = ref<MonthDetailMode>('economic')
const expandedKey = ref<string | null>(null)

function toggleContributions(key: string) {
  expandedKey.value = expandedKey.value === key ? null : key
}

const ITEM_ICONS: Record<string, any> = {
  energy: Zap,
  tolls: Receipt,
  tires: Disc,
  maintenance: Wrench,
  insurance: Shield,
  financing: Briefcase,
  other: Coins,
}

const selectedMonthIndex = computed(() => {
  if (!selectedMonth.value) return -1
  return props.monthlyCosts.findIndex((m: any) => m.month === selectedMonth.value.month)
})

const hasPrevMonth = computed(() => selectedMonthIndex.value > 0)
const hasNextMonth = computed(() => selectedMonthIndex.value >= 0 && selectedMonthIndex.value < props.monthlyCosts.length - 1)

function selectPrevMonth() {
  if (hasPrevMonth.value) {
    selectedMonth.value = props.monthlyCosts[selectedMonthIndex.value - 1]
  }
}

function selectNextMonth() {
  if (hasNextMonth.value) {
    selectedMonth.value = props.monthlyCosts[selectedMonthIndex.value + 1]
  }
}

// A swipe on the body moves between months; the touch is read where it starts and where it ends
let swipeStart: { x: number; y: number } | null = null
function onSwipeStart(e: PointerEvent) {
  swipeStart = e.pointerType === 'touch' && !startsAtScreenEdge(e.clientX, window.innerWidth) ? { x: e.clientX, y: e.clientY } : null
}
function onSwipeEnd(e: PointerEvent) {
  const start = swipeStart
  swipeStart = null
  if (!start) return
  const direction = monthSwipeDirection(e.clientX - start.x, e.clientY - start.y)
  if (direction === 'previous') selectPrevMonth()
  else if (direction === 'next') selectNextMonth()
}

function closeMonthDetail() {
  selectedMonth.value = null
  expandedKey.value = null
}

const selectedMonthBreakdown = computed(() => {
  if (!selectedMonth.value) return null
  const breakdown = buildMonthBreakdown(selectedMonth.value, monthDetailViewMode.value, currency.value)
  return { ...breakdown, items: breakdown.items.map((it) => ({ ...it, icon: ITEM_ICONS[it.key] })) }
})

// The bar follows the view mode, so its per-km figure says which basis it is on
const barPerKmLabel = computed(() => t(monthDetailViewMode.value === 'economic' ? 'dashboard.monthDetailModal.costPricePerKm' : 'dashboard.monthDetailModal.paidPerKm', { unit: distanceUnit() }))

/** A total over the month's distance; 0 for a month without one. */
function perKmOf(total: number): number {
  const km = selectedMonthBreakdown.value?.distanceKm ?? 0
  return km > 0 ? total / km : 0
}

function onKeydown(e: KeyboardEvent) {
  if (!selectedMonth.value) return
  if (e.key === 'ArrowLeft') {
    selectPrevMonth()
  } else if (e.key === 'ArrowRight') {
    selectNextMonth()
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onUnmounted(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <ModalShell
    v-if="selectedMonth && selectedMonthBreakdown"
    :open="true"
    size="lg"
    body-class="space-y-5"
    footer-class="flex-col sm:flex-row sm:items-center justify-between gap-3"
    @update:open="closeMonthDetail"
  >
    <template #title>
        <div class="flex items-center gap-2 sm:gap-3 min-w-0 pr-2">
          <div class="p-2 bg-sky-500/10 text-sky-400 rounded-xl shrink-0">
            <PieChart class="w-5 h-5" />
          </div>
          <div class="min-w-0 truncate">
            <h3 class="truncate text-base font-bold text-white sm:text-lg">{{ formatMonthName(selectedMonthBreakdown.month) }}</h3>
          </div>
        </div>
    </template>
    <template #actions>
          <div class="flex items-center bg-slate-800/80 rounded-xl border border-slate-700/60 p-0.5">
            <button
              type="button"
              :disabled="!hasPrevMonth"
              @click="selectPrevMonth"
              class="tap p-1.5 text-slate-400 hover:text-white disabled:opacity-30 disabled:hover:text-slate-400 rounded-lg hover:bg-slate-700/50 transition-colors"
              :title="$t('dashboard.monthDetailModal.previousMonth')" :aria-label="$t('dashboard.monthDetailModal.previousMonth')"
            >
              <ChevronLeft class="w-4 h-4" />
            </button>
            <button
              type="button"
              :disabled="!hasNextMonth"
              @click="selectNextMonth"
              class="tap p-1.5 text-slate-400 hover:text-white disabled:opacity-30 disabled:hover:text-slate-400 rounded-lg hover:bg-slate-700/50 transition-colors"
              :title="$t('dashboard.monthDetailModal.nextMonth')" :aria-label="$t('dashboard.monthDetailModal.nextMonth')"
            >
              <ChevronRight class="w-4 h-4" />
            </button>
          </div>
    </template>
    <div class="touch-pan-y space-y-5" data-testid="month-detail-body" @pointerdown="onSwipeStart" @pointerup="onSwipeEnd" @pointercancel="swipeStart = null">


      <!-- The month's four figures: the dashboard's cards, in their dense form -->
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
        <KpiCard
          compact
          :label="$t('dashboard.monthDetailModal.totalDistance')"
          :value="formatDistanceValue(selectedMonthBreakdown.distanceKm)"
          :unit="` ${distanceUnit()}`"
        >
          <span class="mt-0.5 block truncate text-xs text-slate-400">
            <template v-if="selectedMonthBreakdown.smoothedKm > 0">{{ $t('dashboard.monthDetailModal.ofWhichKmSmoothed', { unit: distanceUnit(), smoothedKm: formatDistanceValue(selectedMonthBreakdown.smoothedKm) }) }}</template>
            <template v-else>{{ $t('dashboard.monthDetailModal.100GpsDrives') }}</template>
          </span>
        </KpiCard>
        <KpiCard
          compact
          tone="hero"
          :label="$t('dashboard.monthDetailModal.costPerKilometre', { unit: distanceUnit() })"
          :value="selectedMonthBreakdown.economicNetPerKm == null ? null : formatAmount(perDistance(selectedMonthBreakdown.economicNetPerKm), currency, 3)"
          :unit="`/${distanceUnit()}`"
        >
          <span class="mt-0.5 block text-xs text-slate-400">{{ selectedMonthBreakdown.carpoolRevenue > 0 ? $t('dashboard.monthDetailModal.economicNetOfCarpooling') : $t('dashboard.monthDetailModal.economicBasis') }}</span>
        </KpiCard>
        <KpiCard
          compact
          term="cashPaid"
          :label="$t('dashboard.monthDetailModal.totalPaidOutCash')"
          :value="formatAmount(selectedMonthBreakdown.cashNetTotal, currency)"
        >
          <span class="mt-0.5 block text-xs text-slate-400">
            <template v-if="selectedMonthBreakdown.carpoolRevenue > 0">{{ $t('dashboard.monthDetailModal.grossLine', { amount: formatAmount(selectedMonthBreakdown.cashTotal, currency) }) }}</template>
            <template v-else>{{ $t('dashboard.monthDetailModal.paymentsThisMonth') }}</template>
          </span>
        </KpiCard>
        <KpiCard
          compact
          term="economicCost"
          :label="$t('dashboard.monthDetailModal.calculatedRunningCost')"
          :value="formatAmount(selectedMonthBreakdown.economicNetTotal, currency)"
        >
          <span class="mt-0.5 block text-xs text-slate-400">
            <template v-if="selectedMonthBreakdown.carpoolRevenue > 0">{{ $t('dashboard.monthDetailModal.grossCostPriceLine', { gross: formatAmount(selectedMonthBreakdown.economicTotal, currency), amount: selectedMonthBreakdown.costPerKm == null ? '—' : formatAmount(perDistance(selectedMonthBreakdown.costPerKm), currency, 3), unit: distanceUnit() }) }}</template>
            <template v-else>{{ $t('dashboard.monthDetailModal.costPriceLine', { amount: selectedMonthBreakdown.costPerKm == null ? '—' : formatAmount(perDistance(selectedMonthBreakdown.costPerKm), currency, 3), unit: distanceUnit() }) }}</template>
          </span>
        </KpiCard>
      </div>

      <!-- Fixed vs Variable Cost Structure -->
      <div v-if="selectedMonthBreakdown.fixedVar && selectedMonthBreakdown.fixedVar.totalAmount > 0" class="p-3.5 bg-slate-800/40 border border-slate-700/50 rounded-xl space-y-2">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs">
          <span class="font-semibold text-white flex items-center gap-1.5">
            <SlidersHorizontal class="w-3.5 h-3.5 text-slate-400" />
            <span>{{ $t('dashboard.monthDetailModal.fixedVsVariable') }}</span>
          </span>
          <div class="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-3 text-xs">
            <span class="flex items-center gap-1.5 text-slate-300">
              <span class="w-2 h-2 rounded-full bg-slate-500"></span>
              <span>{{ $t('dashboard.monthDetailModal.fixedCosts') }} : <strong class="text-white">{{ formatPercent(selectedMonthBreakdown.fixedVar.fixedPct, 0) }}</strong> ({{ formatAmount(selectedMonthBreakdown.fixedVar.fixedAmount, currency) }})</span>
            </span>
            <span class="text-slate-400 max-sm:hidden" aria-hidden="true">•</span>
            <span class="flex items-center gap-1.5 text-slate-300">
              <span class="w-2 h-2 rounded-full bg-slate-200"></span>
              <span>{{ $t('dashboard.monthDetailModal.variableCosts') }} : <strong class="text-white">{{ formatPercent(selectedMonthBreakdown.fixedVar.variablePct, 0) }}</strong> ({{ formatAmount(selectedMonthBreakdown.fixedVar.variableAmount, currency) }})</span>
            </span>
          </div>
        </div>

        <!-- Bicolor bar -->
        <div class="w-full h-2.5 bg-slate-800 rounded-full overflow-hidden flex" role="progressbar" :aria-label="$t('dashboard.monthDetailModal.fixedVsVariable')">
          <div
            class="bg-slate-500 h-full transition-all duration-300"
            :style="{ width: `${selectedMonthBreakdown.fixedVar.fixedPct}%` }"
            :title="`${$t('dashboard.monthDetailModal.fixedCosts')}: ${selectedMonthBreakdown.fixedVar.fixedPct}%`"
          ></div>
          <div
            class="bg-slate-200 h-full transition-all duration-300"
            :style="{ width: `${selectedMonthBreakdown.fixedVar.variablePct}%` }"
            :title="`${$t('dashboard.monthDetailModal.variableCosts')}: ${selectedMonthBreakdown.fixedVar.variablePct}%`"
          ></div>
        </div>

        <div class="flex items-center justify-between text-xs text-slate-400 flex-wrap gap-1">
          <span>{{ $t('dashboard.monthDetailModal.fixedCostsSub') }}</span>
          <span>{{ $t('dashboard.monthDetailModal.variableCostsSub') }}</span>
        </div>
      </div>

      <!-- Toggle View Mode: Economic Cost vs Cash-Flow -->
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2.5 bg-slate-800/40 border border-slate-700/50 rounded-xl text-xs">
        <span class="text-slate-300 font-medium flex items-center gap-1.5">
          <Info class="w-3.5 h-3.5 text-sky-400 shrink-0" />
          <span>{{ $t('dashboard.monthDetailModal.breakdownCalculationMode') }}</span>
        </span>
        <SegmentedControl
          v-model="monthDetailViewMode"
          class="max-sm:w-full"
          fill
          :label="$t('dashboard.monthDetailModal.breakdownCalculationMode')"
          :options="[
            { value: 'economic', label: $t('dashboard.monthDetailModal.costPriceKm', { unit: distanceUnit(), cur: currencySymbol(currency) }) },
            { value: 'cash', label: $t('dashboard.monthDetailModal.cashExpenses', { cur: currencySymbol(currency) }) },
          ]"
        />
      </div>

      <!-- Content: Donut Chart (Left) + Itemized Breakdown List (Right) -->
      <div class="grid grid-cols-1 md:grid-cols-5 gap-6 items-start">
        <!-- Left (2 cols): Donut Chart -->
        <div class="md:col-span-2 bg-slate-800/30 border border-slate-800 rounded-xl p-4 flex flex-col items-center justify-center">
          <h4 class="text-xs font-bold text-white mb-2 self-start flex items-center gap-1.5">
            <PieChart class="w-3.5 h-3.5 text-sky-400" />
            <span>{{ $t('dashboard.monthDetailModal.breakdownOfTheMonth') }}</span>
          </h4>
          <div class="w-full h-56 sm:h-64 relative">
            <CostDonut
              :items="selectedMonthBreakdown.items.map((it) => ({ label: it.label, color: it.color, amount: it.displayAmount }))"
              :empty-label="$t('dashboard.monthDetailModal.noExpense')"
              :chart-label="$t('dashboard.monthDetailModal.costBreakdownOfTheSelected')"
              :currency="currency"
            />
          </div>
        </div>

        <!-- Right (3 cols): Itemized Table / List -->
        <div class="md:col-span-3 space-y-2">
          <h4 class="text-xs font-bold text-white mb-2 flex items-center justify-between">
            <span>{{ $t('dashboard.monthDetailModal.figuresByExpenseCategory') }}</span>
            <span class="text-xs text-slate-400 font-normal">
              {{ monthDetailViewMode === 'economic' ? $t('dashboard.monthDetailModal.smoothingIncluded') : $t('dashboard.monthDetailModal.cashAmounts') }}
            </span>
          </h4>

          <div class="space-y-1.5">
            <div v-for="item in selectedMonthBreakdown.items" :key="item.key">
              <CostItemRow
                :icon="item.icon"
                :label="item.label"
                :sub="item.note || undefined"
                :amount="item.displayAmount"
                :share-pct="item.sharePct"
                :cost-per-km="item.costPerKm"
                :color="item.color"
                :currency="currency"
              >
                <template v-if="item.subLabel" #badge>
                  <span class="text-xs px-1.5 py-0.5 bg-slate-700 text-slate-300 rounded font-normal">{{ item.subLabel }}</span>
                </template>
                <template v-if="contributionCategory(item.key) && item.displayAmount !== 0" #aside>
                  <button
                    type="button"
                    class="text-xs text-sky-300 hover:text-sky-200 underline-offset-2 hover:underline"
                    :aria-expanded="expandedKey === item.key"
                    :aria-controls="`month-contrib-${item.key}`"
                    @click="toggleContributions(item.key)"
                  >
                    {{ expandedKey === item.key ? $t('dashboard.monthDetailModal.contributions.hide') : $t('dashboard.monthDetailModal.contributions.show') }}
                  </button>
                </template>
              </CostItemRow>
              <div v-if="expandedKey === item.key && contributionCategory(item.key) && vehicleStore.activeVehicle" :id="`month-contrib-${item.key}`">
                <MonthContributions
                  :vehicle-id="vehicleStore.activeVehicle.id"
                  :month="selectedMonthBreakdown.month"
                  :category="contributionCategory(item.key)!"
                  :currency="currency"
                />
              </div>
            </div>
            <!-- What the passengers paid: a credit against the month, listed apart from the costs it reduces -->
            <CostItemRow
              v-if="selectedMonthBreakdown.carpoolRevenue > 0"
              :icon="Users"
              :label="$t('dashboard.monthDetailModal.carpoolRevenue')"
              :sub="$t('dashboard.monthDetailModal.carpoolRevenueSub')"
              :amount="-selectedMonthBreakdown.carpoolRevenue"
              :currency="currency"
              color="#34d399"
              credit
              data-testid="month-carpool-credit"
            />
          </div>

          <!-- Total Row: the net of the carpools first when there are some, the gross month under it -->
          <CostTotalBar
            class="mt-2"
            :total-label="selectedMonthBreakdown.carpoolRevenue > 0 ? $t('dashboard.monthDetailModal.netOfCarpooling') : $t('dashboard.monthDetailModal.monthTotal')"
            :total="formatAmount(selectedMonthBreakdown.carpoolRevenue > 0 ? selectedMonthBreakdown.netTotal : selectedMonthBreakdown.activeTotal, currency)"
            :per-distance-label="barPerKmLabel"
            :per-distance="`${formatAmount(perDistance(perKmOf(selectedMonthBreakdown.carpoolRevenue > 0 ? selectedMonthBreakdown.netTotal : selectedMonthBreakdown.activeTotal)), currency, 3)}/${distanceUnit()}`"
          >
            <div v-if="selectedMonthBreakdown.carpoolRevenue > 0" class="flex items-center justify-between gap-3 pt-3 border-t border-slate-700 text-slate-300" data-testid="month-gross-total">
              <div>
                <span class="text-xs font-semibold">{{ $t('dashboard.monthDetailModal.beforeCarpooling') }}</span>
                <div class="text-base font-bold tabular-nums">{{ formatAmount(selectedMonthBreakdown.activeTotal, currency) }}</div>
              </div>
              <div class="text-right">
                <span class="text-xs font-semibold">{{ barPerKmLabel }}</span>
                <div class="text-base font-bold tabular-nums">{{ formatAmount(perDistance(perKmOf(selectedMonthBreakdown.activeTotal)), currency, 3) }}/{{ distanceUnit() }}</div>
              </div>
            </div>
          </CostTotalBar>
        </div>
      </div>
    </div>

    <template #footer>
        <div class="flex items-center gap-2">
          <router-link
            to="/drives"
            class="btn btn-secondary"
          >
            <Activity class="w-3.5 h-3.5 text-sky-400" />
            <span>{{ $t('dashboard.monthDetailModal.vehicleDrives') }}</span>
          </router-link>
          <router-link
            to="/costs"
            class="btn btn-secondary"
          >
            <Receipt class="w-3.5 h-3.5 text-warning-400" />
            <span>{{ $t('dashboard.monthDetailModal.expensesAndInvoices') }}</span>
          </router-link>
        </div>

        <button
          type="button"
          @click="closeMonthDetail"
          class="btn btn-lg btn-secondary self-end sm:self-auto"
        >
          {{ $t('common.close') }}
        </button>
    </template>
  </ModalShell>
</template>
