<script setup lang="ts">
import { computed } from 'vue'
import { useVehicleStore } from '@/stores/vehicle'
import { formatAmount, formatAmountOrUnknown } from '@/currency'
import { distanceUnit, perDistance } from '@/units'
import type { YearOverview } from '@/utils/yearOverview'
import { DEFAULT_PERIOD } from '@/utils/period'
import MonthlyCostChart from '@/components/dashboard/MonthlyCostChart.vue'

// The last 12 months headline (total, monthly average, per km) paired with the interactive stacked monthly cost chart;
// clicking any bar opens the full month breakdown modal.
const props = defineProps<{ overview: YearOverview; monthlyCosts: any[] | null }>()
const emit = defineEmits<{ 'open-month': [month: any] }>()
const vehicleStore = useVehicleStore()
const money = (v: number) => formatAmount(v || 0, vehicleStore.currency, Math.abs(v) >= 1000 ? 0 : 2)
const perUnit = computed(() => formatAmountOrUnknown(props.overview.perKm == null ? null : perDistance(props.overview.perKm), vehicleStore.currency, 3))
const dashboardPeriod = DEFAULT_PERIOD
</script>

<template>
  <section class="card p-5" data-testid="year-overview">
    <router-link to="/costs" class="block rounded-xl">
      <h2 class="text-xs font-semibold text-slate-400">{{ $t('dashboard.year.title', { months: overview.months }) }}</h2>
      <dl class="mt-2 grid grid-cols-3 gap-3">
        <div>
          <dt class="text-xs text-slate-400">{{ $t('dashboard.year.total') }}</dt>
          <dd class="text-lg font-bold tabular-nums text-white" data-testid="year-total">{{ money(overview.total) }}</dd>
        </div>
        <div>
          <dt class="text-xs text-slate-400">{{ $t('dashboard.year.average') }}</dt>
          <dd class="text-lg font-bold tabular-nums text-white" data-testid="year-average">{{ money(overview.average) }}</dd>
        </div>
        <div>
          <dt class="text-xs text-slate-400">{{ $t('dashboard.year.perKm', { unit: distanceUnit() }) }}</dt>
          <dd class="text-lg font-bold tabular-nums text-white" data-testid="year-per-km">{{ perUnit }}<span v-if="overview.perKm != null" class="text-xs font-normal text-slate-400">/{{ distanceUnit() }}</span></dd>
        </div>
      </dl>
    </router-link>

    <MonthlyCostChart :monthly-costs="monthlyCosts" :period="dashboardPeriod" @open-month="emit('open-month', $event)" />
  </section>
</template>
