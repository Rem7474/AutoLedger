<script setup lang="ts">
import { computed } from 'vue'
import GlossaryTip from '@/components/GlossaryTip.vue'
import { UNKNOWN_AMOUNT, formatAmount } from '@/currency'
import { distanceUnit, formatDistance, perDistance } from '@/units'
import { realCostOver } from '@/utils/realCost'

// What the vehicle really cost per distance over the months of the period: one figure for the charts under it
const props = defineProps<{ months: any[]; currency: string }>()
const real = computed(() => realCostOver(props.months))
const per = (distance: number, digits: number) => formatAmount(perDistance(real.value.perKm ?? 0) * distance, props.currency, digits)
</script>

<template>
  <section class="card space-y-1 px-4 py-4" aria-labelledby="costs-period-rate-title" data-testid="costs-period-rate">
    <h3 id="costs-period-rate-title" class="text-xs font-semibold text-slate-400">
      {{ $t('dashboard.monthDetailModal.realCostPerKm', { unit: distanceUnit() }) }} <GlossaryTip term="realCost" />
    </h3>
    <p class="text-3xl font-extrabold tabular-nums text-hero">
      {{ real.perKm === null ? UNKNOWN_AMOUNT : $t('costs.headline.perKm', { value: per(1, 3), unit: distanceUnit() }) }}
    </p>
    <p class="text-xs tabular-nums text-slate-400">
      <template v-if="real.perKm !== null">{{ $t('costs.periodRate.per100', { value: per(100, 2), unit: distanceUnit() }) }} · </template>{{ $t('costs.periodRate.distance', { distance: formatDistance(real.distanceKm) }) }}
    </p>
    <p v-if="real.perKm !== null && !real.depreciationKnown" class="text-xs text-slate-400">
      {{ $t('dashboard.year.depreciationMissing', { unit: distanceUnit() }) }}
      <router-link to="/vehicle" class="tap-text font-semibold text-slate-100 underline">{{ $t('dashboard.tcoMetricsGrid.depreciationMissingAction') }}</router-link>
    </p>
  </section>
</template>
