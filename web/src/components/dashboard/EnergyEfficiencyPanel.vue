<script setup lang="ts">
import KpiCard from '@/components/KpiCard.vue'
import FigureSecondary from '@/components/FigureSecondary.vue'
import { t } from '@/i18n'
import { formatMonthLabel } from '@/utils/dates'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { Chart, registerables } from 'chart.js'
import { Gauge } from '@/icons'
import EnergyChargingBreakdown from './EnergyChargingBreakdown.vue'
import { AXIS_TEXT, GRID_COLOR, fmt, fmtMoney, fmtPercent, perUnit, mergeAcDcClasses, type ChargeClass, type EnergyStats, type PeriodEnergy } from './energyStats'
import { filterMonthsByPeriod, periodLabel } from '@/utils/period'
import { speedBreakdownRows } from '@/utils/chargingBreakdown'
import SegmentedControl from '@/components/SegmentedControl.vue'
import { usePeriodStore } from '@/stores/period'
import { currencySymbol } from '@/currency'
import { useVehicleStore } from '@/stores/vehicle'
import { distanceUnit } from '@/units'

Chart.register(...registerables)

// What the vehicle uses and what its energy costs over the chosen period. The monthly series comes from the whole
// history (`stats`), cut to the period here, so the three-month average of the first month shown is exact.
const props = defineProps<{ stats: EnergyStats; period: PeriodEnergy }>()

const vehicleStore = useVehicleStore()
const currency = computed(() => vehicleStore.currency)

const periodStore = usePeriodStore()
const range = computed(() => periodStore.costs)
const summary = computed(() => props.period.summary)

const consumptionRef = ref<HTMLCanvasElement | null>(null)
const costRef = ref<HTMLCanvasElement | null>(null)
let consumptionChart: Chart | null = null
let costChart: Chart | null = null

const classLabel = (c: ChargeClass['class']) => ({
  label: t(`dashboard.energyEfficiencyPanel.chargeClass.${c}.label`),
  hint: t(`dashboard.energyEfficiencyPanel.chargeClass.${c}.hint`),
})
const acDc = computed(() => mergeAcDcClasses(props.period.charge_classes))
const speedBreakdown = computed(() => speedBreakdownRows(acDc.value.classes, (c) => classLabel(c).label))

const visibleMonths = computed(() => filterMonthsByPeriod(props.stats.months, range.value))

// A line or bar chart of one value, or of an estimate repeated every month, tells nothing the figures above do not already say.
const hasTrend = (values: (number | null | undefined)[]) => new Set(values.filter((v): v is number => typeof v === 'number').map((v) => v.toFixed(2))).size >= 2
const consumptionTrend = computed(() => hasTrend(visibleMonths.value.map((m) => m.consumption_kwh_100km)))
const costTrend = computed(() => hasTrend(visibleMonths.value.map((m) => m.cost_per_100km)))

const basis = computed(() => props.period.basis)
const showConsumption = computed(() => basis.value.consumption !== 'unavailable' && consumptionTrend.value)
const showCost = computed(() => basis.value.cost !== 'unavailable' && costTrend.value)
// One chart at a time: the cost, or the consumption when asked for or alone
const chosenChart = ref<'cost' | 'consumption'>('cost')
const shownChart = computed(() => (showCost.value && showConsumption.value ? chosenChart.value : showCost.value ? 'cost' : showConsumption.value ? 'consumption' : null))
const hasDerived = computed(() => basis.value.consumption === 'derived' || basis.value.cost === 'derived')

function baseOptions(unit: string) {
  return {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: 'index' as const, intersect: false },
    plugins: {
      legend: { position: 'top' as const, labels: { color: AXIS_TEXT, font: { size: 11 } } },
      tooltip: {
        callbacks: {
          label: (ctx: any) => (ctx.raw === null || ctx.raw === undefined ? '' : `${ctx.dataset.label} : ${fmt(Number(ctx.raw), 2)} ${unit}`),
        },
      },
    },
    scales: {
      x: { grid: { color: GRID_COLOR }, ticks: { color: AXIS_TEXT } },
      y: { beginAtZero: true, grid: { color: GRID_COLOR }, ticks: { color: AXIS_TEXT, callback: (v: any) => `${v}` }, title: { display: true, text: unit, color: AXIS_TEXT } },
    },
  }
}

function drawCharts() {
  consumptionChart?.destroy()
  costChart?.destroy()
  consumptionChart = null
  costChart = null
  const months = visibleMonths.value
  if (months.length === 0) return
  const labels = months.map((m) => formatMonthLabel(m.month))

  if (consumptionRef.value) {
    consumptionChart = new Chart(consumptionRef.value, {
      type: 'line',
      data: {
        labels,
        datasets: [
          {
            label: t('dashboard.energyEfficiencyPanel.consumption'),
            data: months.map((m) => perUnit(m.consumption_kwh_100km) ?? null),
            borderColor: '#38bdf8',
            backgroundColor: '#38bdf8',
            tension: 0.25,
            spanGaps: true,
            pointRadius: 3,
          },
        ],
      },
      options: baseOptions(`kWh/100 ${distanceUnit()}`),
    })
  }

  if (costRef.value) {
    costChart = new Chart(costRef.value, {
      type: 'bar',
      data: {
        labels,
        datasets: [
          {
            type: 'bar',
            label: t('dashboard.energyEfficiencyPanel.month'),
            data: months.map((m) => perUnit(m.cost_per_100km) ?? null),
            backgroundColor: 'rgba(56, 189, 248, 0.7)',
            borderRadius: 4,
          },
          {
            type: 'line',
            label: t('dashboard.energyEfficiencyPanel.threeMonthAverage'),
            data: months.map((m) => perUnit(m.cost_per_100km_trailing) ?? null),
            borderColor: '#f59e0b',
            backgroundColor: '#f59e0b',
            borderWidth: 2,
            tension: 0.25,
            spanGaps: true,
            pointRadius: 2,
          },
        ],
      },
      options: baseOptions(`${currencySymbol(currency.value)}/100 ${distanceUnit()}`),
    })
  }
}

watch([() => props.stats, range, shownChart], async () => {
  await nextTick()
  drawCharts()
}, { immediate: true, flush: 'post' })

onBeforeUnmount(() => {
  consumptionChart?.destroy()
  costChart?.destroy()
})
</script>

<template>
  <section class="card space-y-4 p-5 shadow-sm" aria-labelledby="energy-efficiency-title">
    <div>
      <h3 id="energy-efficiency-title" class="flex items-center gap-2 text-sm font-bold text-white">
        <Gauge class="h-4 w-4 text-info-400" aria-hidden="true" />
        {{ $t('dashboard.energyEfficiencyPanel.energyEfficiency') }}
      </h3>
      <p class="mt-0.5 text-xs text-slate-400">{{ $t('dashboard.energyEfficiencyPanel.whatTheCarUsesAnd') }}</p>
    </div>

    <div class="space-y-3">
      <KpiCard
        lead
        nested
        :label="$t('dashboard.energyEfficiencyPanel.actualConsumption')"
        :period="periodLabel(range)"
        term="atTheWheel"
        :value="fmt(perUnit(summary.consumption_kwh_100km), 1)"
        :unit="` kWh/100 ${distanceUnit()}`"
      />
      <div class="grid grid-cols-2 gap-4 px-1 sm:gap-6 lg:grid-cols-3">
        <FigureSecondary
          :label="$t('dashboard.energyEfficiencyPanel.energyCost')"
          :value="fmtMoney(perUnit(summary.cost_per_100km), currency)"
          :unit="` /100 ${distanceUnit()}`"
        >
          <p class="mt-0.5 text-xs text-slate-400">{{ $t('dashboard.energyEfficiencyPanel.thatIsKwhOnAverage', { price_per_kwh: fmtMoney(summary.price_per_kwh, currency, 3) }) }}</p>
        </FigureSecondary>
        <FigureSecondary
          :label="$t('dashboard.energyEfficiencyPanel.chargingEfficiency')"
          term="chargeEfficiency"
          :value="fmtPercent(summary.charge_efficiency)"
        />
        <FigureSecondary
          :label="$t('dashboard.energyEfficiencyPanel.fullCharge')"
          term="fullChargeCost"
          :value="fmtMoney(summary.cost_per_full_charge ?? undefined, currency)"
          unit=" (0 → 100 %)"
        />
      </div>
    </div>

    <p v-if="summary.sessions_without_cost > 0" class="rounded-lg border border-warning-500/20 bg-warning-500/10 px-3 py-2 text-xs text-warning-300">
      {{ $t('dashboard.energyEfficiencyPanel.chargeSWithoutAKnown', { unit: distanceUnit(), sessions_without_cost: summary.sessions_without_cost }) }}
      <router-link to="/energy?tab=HISTORY&missing=1" class="font-semibold underline">{{ $t('dashboard.energyEfficiencyPanel.completeThem') }}</router-link>
    </p>

    <p v-if="hasDerived" class="rounded-lg border border-info-500/20 bg-info-500/10 px-3 py-2 text-xs text-info-300">
      {{ $t('dashboard.energyEfficiencyPanel.derivedNote') }}
    </p>

    <div v-if="shownChart" class="space-y-2">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h4 class="text-xs font-bold text-slate-200">{{ shownChart === 'cost' ? $t('dashboard.energyEfficiencyPanel.energyCostPer100Km', { unit: distanceUnit() }) : $t('dashboard.energyEfficiencyPanel.monthlyConsumption') }}</h4>
        <SegmentedControl
          v-if="showCost && showConsumption"
          v-model="chosenChart"
          :label="$t('dashboard.energyEfficiencyPanel.chartOf')"
          :options="[
            { value: 'cost', label: $t('dashboard.energyEfficiencyPanel.chartCost') },
            { value: 'consumption', label: $t('dashboard.energyEfficiencyPanel.consumption') },
          ]"
        />
      </div>
      <div class="h-44 sm:h-56">
        <canvas v-if="shownChart === 'cost'" key="cost" ref="costRef" :aria-label="$t('dashboard.energyEfficiencyPanel.monthlyEnergyCostPer100', { unit: distanceUnit() })"></canvas>
        <canvas v-else key="consumption" ref="consumptionRef" :aria-label="$t('dashboard.energyEfficiencyPanel.monthlyConsumptionInKwhPer', { unit: distanceUnit() })"></canvas>
      </div>
    </div>

    <!-- A table is not clipped by sr-only (its width ignores the 1px), so the class goes on a wrapper -->
    <div v-if="visibleMonths.length" class="sr-only">
      <table>
        <caption>{{ $t('dashboard.energyEfficiencyPanel.consumptionAndEnergyCostPer') }}</caption>
        <thead>
          <tr><th>{{ $t('dashboard.energyEfficiencyPanel.month') }}</th><th>kWh/100 {{ distanceUnit() }}</th><th>{{ currencySymbol(currency) }}/100 {{ distanceUnit() }}</th><th>{{ $t('dashboard.energyEfficiencyPanel.3MonthAverage100Km', { unit: distanceUnit(), cur: currencySymbol(currency) }) }}</th></tr>
        </thead>
        <tbody>
          <tr v-for="m in visibleMonths" :key="m.month">
            <td>{{ formatMonthLabel(m.month) }}</td>
            <td>{{ fmt(perUnit(m.consumption_kwh_100km), 1) }}</td>
            <td>{{ fmt(perUnit(m.cost_per_100km), 2) }}</td>
            <td>{{ fmt(perUnit(m.cost_per_100km_trailing), 2) }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <EnergyChargingBreakdown :speed="speedBreakdown" :currency="currency" :unknown-speed-sessions="acDc.unknownSessions" />
  </section>
</template>
