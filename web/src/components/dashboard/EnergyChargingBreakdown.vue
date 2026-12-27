<script setup lang="ts">
import ShareBar from '@/components/ShareBar.vue'
import { computed } from 'vue'
import { fmt, fmtMoney } from './energyStats'
import type { BreakdownRow } from '@/utils/chargingBreakdown'

// How fast the energy was charged: one bar and a line of figures per speed. A single speed says nothing and is not shown.
const props = defineProps<{
  speed: BreakdownRow[]
  currency: string
  // Sessions with no duration, left out of the split
  unknownSpeedSessions?: number
}>()
const parts = computed(() => props.speed.map((r) => ({ label: r.label, color: r.color, amount: r.kwh })))
</script>

<template>
  <div v-if="speed.length > 1" class="space-y-3" data-testid="charging-breakdown">
    <h4 class="text-xs font-bold text-slate-200">{{ $t('dashboard.energyEfficiencyPanel.howTheCarIsCharged') }}</h4>
    <ShareBar :parts="parts" :label="$t('dashboard.energyEfficiencyPanel.howTheCarIsCharged')" />
    <ul class="divide-y divide-slate-800 text-xs">
      <li v-for="r in speed" :key="r.key" class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-2 first:pt-0 last:pb-0">
        <span class="flex items-center gap-2 text-sm font-semibold text-white">
          <span class="h-2.5 w-2.5 shrink-0 rounded-full" :style="{ backgroundColor: r.color }" aria-hidden="true"></span>
          {{ r.label }}
        </span>
        <span class="tabular-nums text-slate-300">
          {{ Math.round(r.sharePct) }} % · {{ fmt(r.kwh, 0) }} kWh ·
          {{ r.pricePerKwh === null ? $t('expenses.chargingInsights.noPrice') : $t('expenses.chargingInsights.pricePerKwh', { price: fmtMoney(r.pricePerKwh, currency, 3) }) }}
        </span>
      </li>
    </ul>
    <p v-if="unknownSpeedSessions" class="text-xs text-slate-400">{{ $t('dashboard.energyEfficiencyPanel.unknownDurationSessions', { count: unknownSpeedSessions }) }}</p>
  </div>
</template>
