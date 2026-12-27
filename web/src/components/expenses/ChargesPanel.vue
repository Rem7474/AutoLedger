<script setup lang="ts">
import type { Charge } from '@/services/api'
import ListSkeleton from '@/components/ListSkeleton.vue'
import EmptyState from '@/components/EmptyState.vue'
import EmptySourceHints from '@/components/EmptySourceHints.vue'
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { intlLocale } from '@/i18n'
import { useVehicleStore } from '@/stores/vehicle'
import { Zap, ExternalLink } from '@/icons'
import BulkSelectionBar from '@/components/BulkSelectionBar.vue'
import SelectionHint from '@/components/SelectionHint.vue'
import ChargeCard from '@/components/expenses/ChargeCard.vue'
import SwipeToDelete from '@/components/SwipeToDelete.vue'
import ToQualifyFilter from '@/components/drives/ToQualifyFilter.vue'
import { useRowSelection } from '@/composables/useRowSelection'
import { editDeleteActions, type SelectionAction } from '@/utils/selectionActions'
import { chargeDeletable } from '@/utils/chargeProvenance'
import { teslamateChargeUrl } from '@/utils/teslamateCharges'
import { t } from '@/i18n'
import { groupChargesByMonth } from '@/utils/expenses'
import { monthHeader } from '@/utils/dayGroups'
import { dayKey } from '@/utils/dates'
import { formatAmount } from '@/currency'
import { formatNumber } from '@/utils/numbers'
import { distanceUnit, formatPerDistanceValue, perDistance } from '@/units'
import { hasEnergyEstimate } from '@/utils/vehicles'

const props = defineProps<{
  charges: Charge[]
  chargesTotal: number
  chargesWithoutCost: number
  loading: boolean
  loadingMoreCharges: boolean
  missingCostOnly: boolean
  /** The list is the charges to complete only: no filter to switch, the page links to the whole list. */
  toCompleteOnly?: boolean
}>()
const emit = defineEmits<{
  'toggle-missing-cost': []
  'import-csv': []
  'load-more': []
  edit: [charge: Charge]
  'review-cost': [charge: Charge, reviewed: boolean]
  delete: [charge: Charge]
  'delete-many': [charges: Charge[]]
  'view-document': [docId: string | null | undefined, filename?: string | null, download?: boolean]
}>()
const router = useRouter()
const vehicleStore = useVehicleStore()

const { selected, selectedIds, selecting, clear, isSelected, toggle } = useRowSelection(
  computed(() => props.charges),
  computed(() => vehicleStore.canEdit),
  (c) => emit('edit', c),
)
const actions = computed<SelectionAction[]>(() => {
  const list = editDeleteActions(selected.value, {
    edit: (c) => emit('edit', c),
    remove: (items) => emit('delete-many', items),
    deletable: chargeDeletable,
    lockedReason: t('expenses.chargesPanel.syncedCannotDelete'),
  })
  const url = selected.value.length === 1 ? teslamateChargeUrl(vehicleStore.activeVehicle, selected.value[0]) : null
  if (url) list.push({ key: 'teslamate', label: t('expenses.teslamateLinks.details'), icon: ExternalLink, run: () => window.open(url, '_blank', 'noopener,noreferrer'), overflow: true })
  return list
})

// The charges loaded so far, which is the whole list until "load more" is needed. A month shows its figures once it is
// complete: the newest-loaded month still lacks its older charges while more pages remain.
const months = computed(() => {
  const today = dayKey()
  const format = (date: Date, withYear: boolean) => date.toLocaleDateString(intlLocale(), { month: 'long', ...(withYear ? { year: 'numeric' } : {}) })
  const grouped = groupChargesByMonth(props.charges, vehicleStore.currency)
  const more = props.charges.length < props.chargesTotal
  return grouped.map((m, i) => ({ ...m, label: monthHeader(m.key, today, format), complete: !(more && i === grouped.length - 1) }))
})
</script>

<template>
  <div class="space-y-3">
    <BulkSelectionBar v-if="vehicleStore.canEdit" :count="selectedIds.length" :actions="actions" @clear="clear" />
    <SelectionHint v-if="vehicleStore.canEdit && charges.length" />
    <!-- Energy estimate banner if configured -->
    <div
      v-if="hasEnergyEstimate(vehicleStore.activeVehicle)"
      class="p-3 bg-info-500/10 border border-info-500/20 rounded-2xl flex flex-wrap items-center justify-between text-xs text-info-300"
    >
      <div class="flex min-w-[min(12rem,100%)] flex-1 items-center gap-2">
        <Zap class="w-4 h-4 shrink-0 text-info-400" />
        <span>
          {{ $t('expenses.chargesPanel.energyEstimateActive') }}
          <strong>{{ $t('expenses.chargesPanel.kwh100km', { unit: distanceUnit(), estimated_kwh_100km: formatPerDistanceValue(Number(vehicleStore.activeVehicle?.estimated_kwh_100km)) }) }}</strong> {{ $t('expenses.chargesPanel.at') }}
          <strong>{{ $t('expenses.chargesPanel.kwh3', { estimated_price_per_kwh: formatAmount(Number(vehicleStore.activeVehicle?.estimated_price_per_kwh), vehicleStore.currency, 4) }) }}</strong>
          {{ $t('expenses.chargesPanel.automaticallyIncludedInTheTco') }}
        </span>
      </div>
      <button
        v-if="vehicleStore.canEdit"
        @click="router.push('/energy?tab=SETTINGS')"
        class="tap-text min-w-11 justify-center shrink-0 font-medium underline hover:text-info-200 transition-colors ml-2"
      >
        {{ $t('common.edit') }}
      </button>
    </div>

    <div v-if="!toCompleteOnly && (chargesWithoutCost > 0 || missingCostOnly)" class="flex flex-wrap items-center gap-2">
      <ToQualifyFilter
        class="max-sm:min-h-11 max-sm:rounded-xl max-sm:text-sm"
        :count="chargesWithoutCost"
        :active="missingCostOnly"
        :label="$t('expenses.costReview.toComplete', { count: chargesWithoutCost })"
        :title="$t('expenses.costReview.toCompleteHint')"
        @toggle="emit('toggle-missing-cost')"
      />
    </div>
    <ListSkeleton v-if="loading" />
    <EmptyState v-else-if="!charges.length && !toCompleteOnly" :icon="Zap" :title="$t('expenses.chargesPanel.empty')">
      <template #actions>
        <EmptySourceHints quick-kind="CHARGE" @import-csv="emit('import-csv')" />
      </template>
    </EmptyState>
    <div v-else-if="charges.length" class="space-y-3">
      <section v-for="month in months" :key="month.key" class="space-y-2">
        <header class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-1 pt-2">
          <h3 class="text-sm font-bold capitalize text-white">{{ month.label }}</h3>
          <p v-if="month.complete" class="text-xs text-slate-400">
            {{ $t('expenses.chargesPanel.monthSummary', { count: $t('expenses.chargesPanel.monthCount', { count: month.charges.length }, month.charges.length), kwh: formatNumber(month.kwh, 1), cost: formatAmount(month.cost, vehicleStore.currency) }) }}
            <template v-if="month.pricePerKwh !== null"> · {{ $t('expenses.chargesPanel.averagePrice', { price: formatAmount(month.pricePerKwh, vehicleStore.currency, 3) }) }}</template>
          </p>
        </header>
        <SwipeToDelete v-for="c in month.charges" :key="c.id" :disabled="!vehicleStore.canEdit || selecting || !chargeDeletable(c)" @delete="emit('delete', c)">
        <ChargeCard
          :c="c"
          :selected="isSelected(c)"
          :selecting="selecting"
          @open="emit('edit', $event)"
          @toggle="toggle"
          @review-cost="(charge, reviewed) => emit('review-cost', charge, reviewed)"
          @view-document="(id, name, download) => emit('view-document', id, name, download)"
        />
        </SwipeToDelete>
      </section>
      <div class="flex items-center justify-between text-xs text-slate-400 px-1">
        <span>{{ $t('expenses.chargesPanel.chargeSShownOutOf', { length: charges.length, chargesTotal }) }}</span>
        <button
          v-if="charges.length < chargesTotal"
          @click="emit('load-more')"
          :disabled="loadingMoreCharges"
          class="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold rounded-xl border border-slate-700 disabled:opacity-50"
        >
          {{ loadingMoreCharges ? $t('common.loading') : $t('expenses.chargesPanel.loadMore') }}
        </button>
      </div>
    </div>
  </div>
</template>
