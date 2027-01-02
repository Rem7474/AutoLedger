<script setup lang="ts">
import { computed, ref } from 'vue'
import GlossaryTip from '@/components/GlossaryTip.vue'
import SegmentedControl from '@/components/SegmentedControl.vue'
import ShareBar from '@/components/ShareBar.vue'
import { formatAmount } from '@/currency'
import { useVehicleStore } from '@/stores/vehicle'
import { formatPercent } from '@/utils/numbers'
import { donutRows, type DonutMode } from '@/utils/donutBreakdown'

// Share of each cost item: in the full cost of ownership, or in what was actually paid. A bar of the parts sits above
// the list of their amounts and shares, largest first.
const props = defineProps<{ tco: any | null; bare?: boolean }>()
const vehicleStore = useVehicleStore()

const mode = ref<DonutMode>('full')
const modes: DonutMode[] = ['full', 'cash']
const rows = computed(() =>
  donutRows(props.tco, mode.value).map((r) => ({
    ...r,
    label: r.key === 'tires' && mode.value === 'cash' ? 'dashboard.donut.tiresCash' : `dashboard.donut.${r.key}`,
  })),
)
</script>

<template>
  <div :class="{ 'card p-5 shadow-sm': !bare }">
    <div class="mb-4 flex flex-col justify-between gap-2 sm:flex-row sm:items-start">
      <div class="min-w-0">
        <h3 class="text-sm font-bold text-white">
          {{ $t(mode === 'full' ? 'dashboard.costBreakdownDonut.fullCostBreakdown' : 'dashboard.donut.cashTitle') }}
          <GlossaryTip :term="mode === 'full' ? 'donutFull' : 'donutCash'" />
        </h3>
        <p class="mt-0.5 text-xs text-slate-400">{{ $t('dashboard.costBreakdownDonut.sincePurchase') }}</p>
      </div>
      <SegmentedControl
        v-model="mode"
        class="whitespace-nowrap sm:shrink-0"
        :label="$t('dashboard.donut.viewMode')"
        :options="modes.map((m) => ({ value: m, label: $t(m === 'full' ? 'dashboard.donut.modeFull' : 'dashboard.donut.modeCash') }))"
      />
    </div>
    <p v-if="mode === 'full' && tco && tco.depreciation_known === false" class="text-xs font-medium text-warning-400 -mt-2 mb-3">{{ $t('dashboard.costBreakdownDonut.depreciationMissing') }}</p>
    <ShareBar
      v-if="tco"
      :parts="rows.map((r) => ({ label: $t(r.label), color: r.color, amount: r.amount }))"
      :label="$t(mode === 'full' ? 'dashboard.costBreakdownDonut.fullCostBreakdownByCategory' : 'dashboard.donut.cashTitle')"
      :empty-label="$t('dashboard.costBreakdownDonut.noCost')"
    />
    <ul class="mt-3 space-y-1.5 text-xs">
      <li v-for="r in rows" :key="r.key" class="flex items-center justify-between gap-3">
        <span class="flex min-w-0 items-center gap-2 text-slate-300">
          <span class="h-2.5 w-2.5 shrink-0 rounded-full" :style="{ backgroundColor: r.color }" aria-hidden="true"></span>
          <span class="truncate">{{ $t(r.label) }}</span>
        </span>
        <span class="shrink-0 tabular-nums text-slate-400">
          <span class="font-semibold text-white">{{ formatAmount(r.amount, vehicleStore.currency) }}</span>
          · {{ formatPercent(r.sharePct, r.sharePct < 1 ? 1 : 0) }}
        </span>
      </li>
    </ul>
  </div>
</template>
