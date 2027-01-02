<script setup lang="ts">
import { intlLocale, t } from '@/i18n'
import { formatDistance } from '@/units'
import { ref, computed, watch } from 'vue'
import { api } from '@/services/api'
import { useVehicleStore } from '@/stores/vehicle'
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight } from '@/icons'
import { formatAmount } from '@/currency'
import { orderActionsByGap, type CompletenessGap } from '@/utils/completenessGaps'
import { dataAlertLine, type DataAlert } from '@/utils/dataAlerts'

// What of the vehicle's records needs a look, as rows like those of what is coming up: the completeness score, which
// opens on what is missing and on what the score covers, then one row per entry that looks mistyped.
const props = defineProps<{ tco: any | null; vehicleId: string; initialAlerts?: DataAlert[] | null }>()
const vehicleStore = useVehicleStore()

// Entries that look mistyped: computed at each load, nothing is stored, so correcting the entry clears the line.
// When the parent (Home dashboard BFF) already fetched alerts, reuse them instead of firing a second request.
const dataAlerts = ref<DataAlert[]>(props.initialAlerts ?? [])
watch(
  () => [props.vehicleId, props.initialAlerts] as const,
  async ([id, provided]) => {
    if (provided !== undefined && provided !== null) {
      dataAlerts.value = provided
      return
    }
    dataAlerts.value = []
    if (!id) return
    try {
      const res = await api.getDataAlerts(id)
      if (id === props.vehicleId) dataAlerts.value = res.alerts ?? []
    } catch (err) {
      console.error('Failed to load data alerts', err)
    }
  },
  { immediate: true },
)
const alertLines = computed(() => dataAlerts.value.map((a) => dataAlertLine(a, vehicleStore.currency)))

const dataQuality = ref<any | null>(null)
const showDataQuality = ref(false)

async function toggleDataQuality() {
  showDataQuality.value = !showDataQuality.value
  if (showDataQuality.value && props.vehicleId) {
    try {
      dataQuality.value = await api.getDataQuality(props.vehicleId)
    } catch (err) {
      console.error('Failed to load data quality', err)
    }
  }
}

const issueLabels: Record<string, () => string> = {
  ODOMETER_GAP: () => t('dashboard.dataQualityCard.odometerGap'),
  ODOMETER_REGRESSION: () => t('dashboard.dataQualityCard.odometerRegression'),
  DISTANCE_MISMATCH: () => t('dashboard.dataQualityCard.distanceMismatch'),
}

const RING_LENGTH = 2 * Math.PI * 15.5

// Below half the score is amber: that is when the figures above are really unreliable. Above, it is a to-do, not an alert.
const score = computed(() => props.tco?.completeness?.score_pct ?? 0)
const scored = computed(() => props.tco?.completeness?.score_available !== false)
const low = computed(() => scored.value && score.value < 50)
const complete = computed(() => scored.value && !!props.tco?.completeness?.is_complete)
const ringColor = computed(() => (low.value ? 'stroke-warning-400' : score.value >= 90 ? 'stroke-success-400' : 'stroke-slate-300'))
const scoreTint = computed(() => (complete.value ? 'bg-success-500/15 text-success-400' : low.value ? 'bg-warning-500/15 text-warning-400' : 'bg-slate-800 text-slate-300'))

// The action names what the depreciation lacks instead of asking to enter the whole acquisition again
function acquisitionLabel(fields: string[]): string {
  const resale = fields.includes('resale_value')
  const holding = fields.includes('holding_period')
  if (fields.includes('purchase_price')) return t('dashboard.dataQualityCard.enterThePrice')
  if (resale && holding) return t('dashboard.dataQualityCard.enterTheResaleAndHolding')
  if (resale) return t('dashboard.dataQualityCard.enterTheResale')
  if (holding) return t('dashboard.dataQualityCard.enterTheHolding')
  return t('dashboard.dataQualityCard.enterTheAcquisition')
}

interface Dimension {
  key: string
  label: string
  value: string
}

const dimensions = computed<Dimension[]>(() =>
  ((props.tco?.completeness?.dimensions ?? []) as any[]).map((d) => ({
    key: d.key,
    label: t(`dashboard.dataQualityCard.dimensions.${d.label_key || d.key}`),
    value: d.applicable ? `${d.score_pct} %` : t('dashboard.dataQualityCard.notApplicable'),
  })),
)
const cappedByDepreciation = computed(() => props.tco?.completeness?.acquisition_missing && props.tco?.depreciation_known === false && score.value < 60)

interface Action {
  key: string
  to: string
  label: string
  hint?: string
  /** What the gap this action removes is worth, empty when unknown. */
  note?: string
}

// What a gap is worth, an order of magnitude from the vehicle's own prices; the depreciation is the largest item
// and is not estimated
function gapNote(gap: CompletenessGap | null): string {
  if (!gap) return ''
  if (gap.key === 'depreciation') return t('dashboard.dataQualityCard.gapLargest')
  if (gap.amount != null) return t('dashboard.dataQualityCard.gapAmount', { amount: formatAmount(gap.amount, vehicleStore.currency, 0) })
  return ''
}

const actions = computed<Action[]>(() => {
  const c = props.tco?.completeness
  if (!c) return []
  const list: (Action & { show: boolean })[] = [
    { key: 'charges', to: '/energy?tab=HISTORY&missing=1', label: t('dashboard.dataQualityCard.completeTheCharges'), show: c.charges_without_cost > 0 },
    { key: 'drives', to: '/drives', label: t('dashboard.dataQualityCard.qualifyTheDrives'), show: c.unqualified_drives > 0 },
    { key: 'insurance', to: '/costs?theme=insurance', label: t('dashboard.dataQualityCard.enterTheInsurance'), show: !!c.insurance_missing },
    { key: 'acquisition', to: '/vehicle', label: acquisitionLabel(c.acquisition_missing_fields ?? []), show: !!c.acquisition_missing },
    {
      key: 'startOdometer',
      to: '/vehicle',
      label: t('dashboard.dataQualityCard.enterTheStartOdometer'),
      hint: t('dashboard.dataQualityCard.enterTheStartOdometerHint'),
      show: !!c.start_odometer_missing,
    },
    {
      key: 'unconverted',
      to: c.unconverted_target === 'expenses' ? '/costs' : '/energy?tab=HISTORY&missing=1',
      label: t('dashboard.dataQualityCard.enterTheExchangeRate'),
      show: c.unconverted_expenses > 0,
    },
    { key: 'fillUp', to: '/energy?tab=HISTORY', label: t('dashboard.dataQualityCard.enterAFillUp'), show: vehicleStore.capabilities.refuels && !props.tco.fuel_fill_ups },
    {
      key: 'consumption',
      to: '/energy?tab=SETTINGS',
      label: t('dashboard.dataQualityCard.enterAverageConsumption'),
      hint: t('dashboard.dataQualityCard.enterAverageConsumptionHint'),
      show: vehicleStore.capabilities.charges && !vehicleStore.capabilities.refuels && c.untracked_distance_km > 0 && !props.tco.estimated_energy_cost,
    },
  ]
  return orderActionsByGap(list.filter((a) => a.show), c.gaps).map((a) => ({ ...a, note: gapNote(a.gap) }))
})
const hasOdometerIssues = computed(() => (props.tco?.completeness?.odometer_gaps ?? 0) > 0 || (props.tco?.completeness?.odometer_anomalies ?? 0) > 0)
const todoCount = computed(() => actions.value.length + (hasOdometerIssues.value ? 1 : 0))
const open = ref(false)
const expandable = computed(() => todoCount.value > 0 || (scored.value && dimensions.value.length > 0))
// The line under the score: why there is none or why it is capped, else how the vehicle is tracked and what is left to do
const summary = computed(() => {
  if (!scored.value) return t('dashboard.dataQualityCard.noScoreHint')
  if (cappedByDepreciation.value) return t('dashboard.dataQualityCard.capped')
  const parts: string[] = []
  if (!vehicleStore.capabilities.sync) parts.push(t('dashboard.dataQualityCard.manualTrackingNotice'))
  if (todoCount.value > 0) parts.push(t('dashboard.dataQualityCard.toComplete', { count: todoCount.value }, todoCount.value))
  return parts.length ? parts.join(' · ') : t('dashboard.dataQualityCard.showDimensions')
})
// The card is for what needs a look: it stays out of the page while the figures are complete and no entry looks mistyped
const needsAttention = computed(() => !!props.tco?.completeness && (!props.tco.completeness.is_complete || alertLines.value.length > 0))
</script>

<template>
  <section v-if="needsAttention" aria-labelledby="today-to-check" data-testid="to-check">
    <h2 id="today-to-check" class="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-slate-400">{{ $t('dashboard.today.toCheck') }}</h2>
    <ul class="card divide-y divide-slate-800/70 overflow-hidden">
      <li>
        <component
          :is="expandable ? 'button' : 'div'"
          :type="expandable ? 'button' : undefined"
          :aria-expanded="expandable ? open : undefined"
          class="flex w-full min-h-14 items-center gap-3 px-4 py-3 text-left"
          :class="{ 'transition-colors active:bg-slate-800/60': expandable }"
          data-testid="completeness-row"
          @click="expandable && (open = !open)"
        >
          <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl" :class="scoreTint">
            <CheckCircle2 v-if="complete" class="h-5 w-5" aria-hidden="true" />
            <svg v-else-if="scored" class="h-6 w-6 -rotate-90" viewBox="0 0 36 36" fill="none" aria-hidden="true">
              <circle cx="18" cy="18" r="15.5" stroke-width="4.5" class="stroke-slate-700" />
              <circle cx="18" cy="18" r="15.5" stroke-width="4.5" stroke-linecap="round" :stroke-dasharray="RING_LENGTH" :stroke-dashoffset="RING_LENGTH * (1 - score / 100)" :class="ringColor" />
            </svg>
            <AlertTriangle v-else class="h-5 w-5" aria-hidden="true" />
          </span>
          <span class="min-w-0 flex-1">
            <span v-if="scored" class="block text-sm font-semibold text-white">{{ $t('dashboard.dataQualityCard.tcoComplete', { score_pct: tco.completeness.score_pct }) }}</span>
            <span v-else class="block text-sm font-semibold text-white" data-testid="completeness-no-score">{{ $t('dashboard.dataQualityCard.noScore') }}</span>
            <span class="block text-xs" :class="low ? 'text-warning-400' : 'text-slate-400'" :data-testid="cappedByDepreciation ? 'completeness-capped' : undefined">{{ summary }}</span>
          </span>
          <ChevronDown v-if="expandable" class="h-5 w-5 shrink-0 text-slate-500 transition-transform" :class="{ 'rotate-180': open }" aria-hidden="true" />
        </component>

        <div v-if="expandable && open" class="space-y-3 border-t border-slate-800/70 px-4 py-3">
          <div v-if="todoCount > 0">
            <p v-if="actions.some((a) => a.note)" class="mb-1 text-xs text-slate-400">{{ $t('dashboard.dataQualityCard.gapsHint') }}</p>
            <router-link v-for="action in actions" :key="action.key" :to="action.to" :title="action.hint" class="flex min-h-11 items-center gap-3 text-sm font-semibold text-slate-100">
              <span class="min-w-0 flex-1">{{ action.label }}</span>
              <span v-if="action.note" class="shrink-0 text-xs font-normal text-slate-400">{{ action.note }}</span>
              <ChevronRight class="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
            </router-link>
            <button v-if="hasOdometerIssues" type="button" class="flex w-full min-h-11 items-center gap-3 text-left text-sm font-semibold text-slate-100" :aria-expanded="showDataQuality" @click="toggleDataQuality">
              <span class="min-w-0 flex-1">{{ showDataQuality ? $t('dashboard.dataQualityCard.hideIssues') : $t('dashboard.dataQualityCard.showIssues') }}</span>
              <ChevronDown class="h-4 w-4 shrink-0 text-slate-500 transition-transform" :class="{ 'rotate-180': showDataQuality }" aria-hidden="true" />
            </button>
            <ul v-if="showDataQuality && dataQuality" class="max-h-64 space-y-1 overflow-y-auto">
              <li v-for="issue in dataQuality.issues" :key="issue.type + issue.drive_id" class="flex items-center justify-between gap-3 rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200">
                <span>{{ new Date(issue.date).toLocaleString(intlLocale(), { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) }} — {{ issueLabels[issue.type]?.() || issue.type }}</span>
                <span class="shrink-0 tabular-nums">{{ issue.km > 0 ? '+' : '' }}{{ formatDistance(issue.km, 1) }}</span>
              </li>
            </ul>
          </div>
          <div v-if="scored && dimensions.length">
            <p class="text-xs font-semibold text-slate-400">{{ $t('dashboard.dataQualityCard.showDimensions') }}</p>
            <ul class="mt-1 space-y-1 text-xs text-slate-300" data-testid="completeness-dimensions">
              <li v-for="d in dimensions" :key="d.key" class="flex items-center justify-between gap-3">
                <span>{{ d.label }}</span>
                <span class="tabular-nums text-slate-400">{{ d.value }}</span>
              </li>
            </ul>
          </div>
        </div>
      </li>

      <li v-for="line in alertLines" :key="line.key" data-testid="data-alert">
        <router-link :to="line.to" class="flex min-h-14 items-center gap-3 px-4 py-3 transition-colors active:bg-slate-800/60">
          <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-warning-500/15 text-warning-400">
            <AlertTriangle class="h-5 w-5" aria-hidden="true" />
          </span>
          <span class="min-w-0 flex-1 text-xs text-slate-200">{{ line.text }}</span>
          <ChevronRight class="h-5 w-5 shrink-0 text-slate-500" aria-hidden="true" />
        </router-link>
      </li>
    </ul>
  </section>
</template>
