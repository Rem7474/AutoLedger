<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { Chart, registerables } from 'chart.js'
import { MapPin, PiggyBank, ChevronDown } from '@/icons'
import ShareBar from '@/components/ShareBar.vue'
import KpiCard from '@/components/KpiCard.vue'
import SegmentedControl from '@/components/SegmentedControl.vue'
import { useIsMobile } from '@/composables/useIsMobile'
import { currencySymbol, formatAmount } from '@/currency'
import { intlLocale, t } from '@/i18n'
import { formatNumber, formatPercent } from '@/utils/numbers'
import { formatDistance } from '@/units'
import {
  placeShares,
  estimatedSeries,
  groupColors,
  groupLabel,
  monthlyDatasets,
  monthlyPrices,
  savingsView,
  totalsWithEstimate,
  unclassifiedShare,
  OUTSIDE_CATEGORY,
  type BreakdownMode,
  type PlaceStats,
} from '@/utils/chargingInsights'
import { placeCategoryKey } from '@/utils/chargingPlaces'

Chart.register(...registerables)

// Energy and price of the charges by month and by place, and what charging everything at home would have cost.
const props = defineProps<{ stats: PlaceStats; currency: string }>()
const emit = defineEmits<{ 'manage-places': [] }>()

const AXIS_TEXT = '#94a3b8'
const GRID_COLOR = '#1e293b'
const ESTIMATED_COLOR = '#475569'

const detailsOpen = ref(false)
// The months are drawn from a tablet up: on a phone the chart at the top of the page already tells how they went
const isMobile = useIsMobile()
const mode = ref<BreakdownMode>('energy')
const unclassifiedLabel = computed(() => t('expenses.chargingInsights.unclassified'))
const outsideLabel = computed(() => t(placeCategoryKey('OUTSIDE')))
const colors = computed(() => groupColors(props.stats.groups))
const savings = computed(() => savingsView(props.stats.home_savings))
const totals = computed(() => totalsWithEstimate(props.stats.summary))
const empty = computed(() => props.stats.summary.sessions === 0 && totals.value.estimatedKwh === 0)
// A place named like its category would read twice ("Home · Home")
const showCategory = (g: { name?: string; category?: string }) => !!g.category && g.category !== OUTSIDE_CATEGORY && (g.name ?? '').trim().toLowerCase() !== t(placeCategoryKey(g.category)).toLowerCase()
const share = computed(() => unclassifiedShare(props.stats))
const shares = computed(() => placeShares(props.stats.groups, colors.value, unclassifiedLabel.value, outsideLabel.value))
const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString(intlLocale(), { month: 'short', year: '2-digit', timeZone: 'UTC' })

const energyRef = ref<HTMLCanvasElement | null>(null)
const priceRef = ref<HTMLCanvasElement | null>(null)
let energyChart: Chart | null = null
let priceChart: Chart | null = null

// The energy of the distance driven before tracking started: the same bar the dashboard counts, in a muted tone
function estimatedDatasets(s: PlaceStats) {
  const data = estimatedSeries(s, mode.value)
  return data ? [{ label: t('expenses.chargingInsights.estimated'), data, backgroundColor: ESTIMATED_COLOR, stack: 'stack' }] : []
}

function draw() {
  energyChart?.destroy()
  priceChart?.destroy()
  energyChart = priceChart = null
  const s = props.stats
  if (!s.series.length) return
  const labels = s.series.map((m) => monthLabel(m.month))
  if (energyRef.value) {
    energyChart = new Chart(energyRef.value, {
      type: 'bar',
      data: {
        labels,
        datasets: [
          ...monthlyDatasets(s, colors.value, unclassifiedLabel.value, mode.value, outsideLabel.value).map((d) => ({ label: d.label, data: d.data, backgroundColor: d.color, stack: 'stack' })),
          ...estimatedDatasets(s),
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: 'bottom', labels: { color: AXIS_TEXT, font: { size: 11 }, boxWidth: 10 } },
          tooltip: {
            callbacks: {
              label: (ctx) => ` ${ctx.dataset.label}: ${mode.value === 'energy' ? `${formatNumber(Number(ctx.raw), 1)} kWh` : formatAmount(Number(ctx.raw), props.currency)}`,
            },
          },
        },
        scales: {
          x: { stacked: true, grid: { color: GRID_COLOR }, ticks: { color: AXIS_TEXT } },
          y: { stacked: true, grid: { color: GRID_COLOR }, ticks: { color: AXIS_TEXT } },
        },
      },
    })
  }
  if (priceRef.value) {
    priceChart = new Chart(priceRef.value, {
      type: 'line',
      data: {
        labels,
        datasets: [{ label: t('expenses.chargingInsights.price'), data: monthlyPrices(s), borderColor: '#38bdf8', backgroundColor: '#38bdf8', tension: 0, pointRadius: 3, spanGaps: false }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { label: (ctx) => (ctx.raw == null ? ` ${t('expenses.chargingInsights.noPrice')}` : ` ${formatAmount(Number(ctx.raw), props.currency, 3)}/kWh`) } },
        },
        scales: {
          x: { grid: { color: GRID_COLOR }, ticks: { color: AXIS_TEXT } },
          y: { beginAtZero: true, grid: { color: GRID_COLOR }, ticks: { color: AXIS_TEXT } },
        },
      },
    })
  }
}

// The charts exist from a tablet up only
watch([() => props.stats, mode, energyRef], async () => {
  await nextTick()
  draw()
}, { immediate: true, flush: 'post' })
onBeforeUnmount(() => {
  energyChart?.destroy()
  priceChart?.destroy()
})
</script>

<template>
  <section class="card p-4 space-y-4" aria-labelledby="charging-insights-title">
    <header class="flex flex-wrap items-center justify-between gap-2">
      <h3 id="charging-insights-title" class="text-sm font-bold text-white">{{ $t('expenses.chargingInsights.title') }}</h3>
      <button type="button" class="btn btn-secondary" @click="emit('manage-places')">
        <MapPin class="w-3.5 h-3.5 text-sky-400" />
        <span>{{ $t('expenses.chargingInsights.places') }}</span>
      </button>
    </header>

    <p v-if="empty" class="text-xs text-slate-400 py-6 text-center">{{ $t('expenses.chargingInsights.emptyPeriod') }}</p>
    <template v-else>
    <div class="grid grid-cols-2 lg:grid-cols-4 gap-2.5 items-start">
      <KpiCard compact :label="$t('expenses.chargingInsights.totalCost')" :value="totals.cost === null ? null : formatAmount(totals.cost, currency)" data-testid="charging-total-cost">
        <p v-if="totals.estimatedCost > 0" class="mt-1 text-xs text-slate-400">{{ $t('expenses.chargingInsights.estimatedCost', { amount: formatAmount(totals.estimatedCost, currency) }) }}</p>
      </KpiCard>
      <KpiCard compact :label="$t('expenses.chargingInsights.energy')" :value="formatNumber(totals.kwh, 0)" unit=" kWh">
        <p class="mt-1 text-xs text-slate-400">{{ $t('expenses.chargingInsights.sessionsCount', { count: stats.summary.sessions }, stats.summary.sessions) }}</p>
        <p v-if="totals.estimatedKwh > 0" class="text-xs text-slate-400">{{ $t('expenses.chargingInsights.estimatedPart', { kwh: formatNumber(totals.estimatedKwh, 0), distance: formatDistance(totals.estimatedKm) }) }}</p>
      </KpiCard>
      <KpiCard
        compact
        :label="$t('expenses.chargingInsights.price')"
        :value="stats.summary.price_per_kwh === null ? null : formatAmount(stats.summary.price_per_kwh, currency, 3)"
        unit="/kWh"
      >
        <p v-if="stats.summary.free_sessions" class="mt-1 text-xs text-slate-400">{{ $t('expenses.chargingInsights.free', { count: stats.summary.free_sessions }) }}</p>
      </KpiCard>
      <KpiCard
        compact
        :label="$t('expenses.chargingInsights.savings.title')"
        :value="savings.state === 'ok'
          ? $t(`expenses.chargingInsights.savings.${savings.better ? 'better' : 'worse'}${savings.pct === null ? '' : 'Pct'}`, { amount: formatAmount(savings.amount, currency), pct: savings.pct === null ? '' : formatPercent(savings.pct, 0) })
          : null"
        :icon="PiggyBank"
        :tone="savings.state === 'ok' ? (savings.better ? 'success' : 'warning') : 'default'"
        :tinted="savings.state === 'ok'"
      >
        <template v-if="savings.state === 'ok'">
          <p class="mt-1 text-xs text-slate-400">
            {{ $t('expenses.chargingInsights.savings.short', { kwh: formatNumber(savings.awayKwh, 0), price: formatAmount(savings.homePrice, currency, 3) }) }}
          </p>
          <button
            type="button"
            class="mt-1 inline-flex items-center gap-1 self-start text-xs text-slate-400 hover:text-white"
            :aria-expanded="detailsOpen"
            @click="detailsOpen = !detailsOpen"
          >
            {{ $t(detailsOpen ? 'expenses.chargingInsights.savings.hideDetails' : 'expenses.chargingInsights.savings.details') }}
            <ChevronDown class="w-3 h-3 transition-transform" :class="detailsOpen ? 'rotate-180' : ''" />
          </button>
          <p v-if="detailsOpen" class="mt-2 border-t border-slate-800 pt-2 text-xs text-slate-300">
            {{ $t(savings.better ? 'expenses.chargingInsights.savings.basis' : 'expenses.chargingInsights.savings.worseBasis', {
              kwh: formatNumber(savings.awayKwh, 0),
              cost: formatAmount(savings.awayCost, currency),
              home: formatAmount(savings.hypotheticalCost, currency),
              price: formatAmount(savings.homePrice, currency, 3),
            }) }}
          </p>
        </template>
        <p v-else class="mt-1 text-xs text-slate-400">{{ $t(savings.reasonKey) }}</p>
      </KpiCard>
    </div>

    <div class="space-y-2">
      <h4 class="text-xs font-bold text-white">{{ $t('expenses.chargingInsights.breakdown') }}</h4>
      <p v-if="stats.summary.unknown_sessions" class="text-xs text-warning-400">{{ $t('expenses.chargingInsights.unknownCost', { count: stats.summary.unknown_sessions, kwh: formatNumber(stats.summary.unknown_kwh, 0) }) }}</p>
      <ShareBar :parts="shares" :label="$t('expenses.chargingInsights.chartLabel')" />
      <div>
        <div class="overflow-x-auto">
          <table class="w-full text-xs">
            <thead>
              <tr class="text-slate-400 text-left">
                <th class="py-1 pr-2 font-medium">{{ $t('expenses.chargingInsights.colPlace') }}</th>
                <th class="py-1 px-2 font-medium text-right">{{ $t('expenses.chargingInsights.colEnergy') }}</th>
                <th class="py-1 px-2 font-medium text-right">{{ $t('expenses.chargingInsights.colCost') }}</th>
                <th class="py-1 pl-2 font-medium text-right">{{ $t('expenses.chargingInsights.colPrice', { cur: currencySymbol(currency) }) }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="g in stats.groups" :key="g.key || 'none'" class="border-t border-slate-800 align-top">
                <td class="py-1.5 pr-2">
                  <span class="inline-block w-2.5 h-2.5 rounded-full mr-1.5" :style="{ backgroundColor: colors[g.key] }"></span>
                  <span class="font-semibold text-white">{{ groupLabel(g, unclassifiedLabel, outsideLabel) }}</span>
                  <span v-if="showCategory(g)" class="text-slate-500"> · {{ $t(placeCategoryKey(g.category!)) }}</span>
                  <p class="text-slate-400">
                    {{ $t('expenses.chargingInsights.sessionsCount', { count: g.sessions }, g.sessions) }}
                    <template v-if="g.free_sessions"> · {{ $t('expenses.chargingInsights.free', { count: g.free_sessions }) }}</template>
                  </p>
                  <p v-if="g.unknown_sessions" class="text-warning-400">{{ $t('expenses.chargingInsights.unknownCost', { count: g.unknown_sessions, kwh: formatNumber(g.unknown_kwh, 0) }) }}</p>
                </td>
                <td class="py-1.5 px-2 text-right text-slate-200 tabular-nums">{{ formatNumber(g.kwh_added, 1) }}</td>
                <td class="py-1.5 px-2 text-right text-slate-200 tabular-nums">{{ formatAmount(g.cost, currency) }}</td>
                <td class="py-1.5 pl-2 text-right text-slate-200 tabular-nums">{{ g.price_per_kwh !== null ? formatAmount(g.price_per_kwh, currency, 3) : '—' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <p class="text-xs text-slate-500">{{ $t('expenses.chargingInsights.basis') }}</p>
      <p v-if="share > 0.05" class="text-xs text-warning-400">
        {{ $t('expenses.chargingInsights.noteUnclassified', { share: formatPercent(share * 100, 0) }) }}
        <button type="button" class="underline hover:text-warning-300" @click="emit('manage-places')">{{ $t('expenses.chargingInsights.classify') }}</button>
      </p>
      <p v-if="stats.summary.zero_kwh_sessions" class="text-xs text-slate-500">{{ $t('expenses.chargingInsights.noteZero', { count: stats.summary.zero_kwh_sessions }, stats.summary.zero_kwh_sessions) }}</p>
    </div>
    <div v-if="!isMobile" class="space-y-3 border-t border-slate-800 pt-4" data-testid="charging-months">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h4 class="text-xs font-bold text-white">{{ $t('expenses.chargingInsights.monthByMonth') }}</h4>
        <SegmentedControl
          v-model="mode"
          :label="$t('expenses.chargingInsights.breakdownBy')"
          :options="[
            { value: 'energy', label: $t('expenses.chargingInsights.byEnergy') },
            { value: 'cost', label: $t('expenses.chargingInsights.byCost') },
          ]"
        />
      </div>
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <figure class="space-y-1.5">
          <figcaption class="text-xs font-bold text-white">{{ mode === 'energy' ? $t('expenses.chargingInsights.monthlyEnergy') : $t('expenses.chargingInsights.monthlyCost', { cur: currencySymbol(currency) }) }}</figcaption>
          <div class="h-52"><canvas ref="energyRef" :aria-label="mode === 'energy' ? $t('expenses.chargingInsights.monthlyEnergy') : $t('expenses.chargingInsights.monthlyCost', { cur: currencySymbol(currency) })"></canvas></div>
        </figure>
        <figure class="space-y-1.5">
          <figcaption class="text-xs font-bold text-white">{{ $t('expenses.chargingInsights.monthlyPrice', { cur: currencySymbol(currency) }) }}</figcaption>
          <div class="h-52"><canvas ref="priceRef" :aria-label="$t('expenses.chargingInsights.monthlyPrice', { cur: currencySymbol(currency) })"></canvas></div>
        </figure>
      </div>
    </div>
    </template>
  </section>
</template>
