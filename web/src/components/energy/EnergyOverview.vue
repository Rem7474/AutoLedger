<script setup lang="ts">
import { computed, watch } from 'vue'
import { Gauge } from '@/icons'
import EmptyState from '@/components/EmptyState.vue'
import LoadError from '@/components/LoadError.vue'
import EnergyEfficiencyPanel from '@/components/dashboard/EnergyEfficiencyPanel.vue'
import EnergyTemperatureSection from '@/components/dashboard/EnergyTemperatureSection.vue'
import EnergyBatterySection from '@/components/dashboard/EnergyBatterySection.vue'
import ChargingInsights from '@/components/expenses/ChargingInsights.vue'
import type { EnergyOverviewData } from '@/components/dashboard/energyStats'
import { api } from '@/services/api'
import { useVehicleStore } from '@/stores/vehicle'
import { usePeriodStore } from '@/stores/period'
import { useVehicleResource } from '@/composables/useVehicleResource'
import { placeStatsParams } from '@/utils/period'

// The overview of the Energy page, read in one request. It follows the period bar that the page
// shows above it, set up first so that the period of the address is known before the first request; what only means
// something over time (the effect of the cold, the battery) sits apart, under a title that says so.
defineProps<{ grafanaUrl?: string | null }>()
const emit = defineEmits<{ 'manage-places': [] }>()

const vehicleStore = useVehicleStore()
const periodStore = usePeriodStore()
const params = computed(() => placeStatsParams(periodStore.costs))
const { data, loading, error, load } = useVehicleResource<EnergyOverviewData | null>(() => null, (id) => api.getEnergyOverview(id, params.value))

watch(() => [vehicleStore.activeVehicle?.id, vehicleStore.lastSyncTimestamp, JSON.stringify(params.value)], () => load(data.value !== null), { immediate: true })
// The page pulls to refresh for whichever tab is on screen
defineExpose({ reload: () => load(true) })

const hasEfficiency = computed(() => (data.value?.stats.months.length ?? 0) > 0)
const hasTemperature = computed(() => (data.value?.stats.temperature_bins.length ?? 0) > 0)
const hasBattery = computed(() => (data.value?.stats.battery_health.length ?? 0) > 0 || data.value?.stats.summary.estimated_capacity_kwh !== undefined)
</script>

<template>
  <div class="space-y-6">
    <LoadError v-if="error !== null" :message="error" @retry="load()" />
    <div v-else-if="loading && !data" class="space-y-6 animate-pulse motion-reduce:animate-none" data-testid="energy-skeleton">
      <div class="h-72 card"></div>
      <div class="h-72 card"></div>
    </div>
    <template v-else-if="data">
      <EmptyState v-if="!hasEfficiency" :icon="Gauge" :title="$t('dashboard.energyEfficiencyPanel.noData')">
        {{ $t('dashboard.energyEfficiencyPanel.noDataHint') }}
      </EmptyState>
      <EnergyEfficiencyPanel v-else :stats="data.stats" :period="data.period" :place-stats="data.place_stats" />

      <ChargingInsights :stats="data.place_stats" :currency="vehicleStore.currency" @manage-places="emit('manage-places')" />

      <section v-if="hasTemperature || hasBattery" class="card space-y-4 p-5" aria-labelledby="energy-history-title" data-testid="energy-history">
        <div>
          <h3 id="energy-history-title" class="text-sm font-bold text-white">{{ $t('dashboard.energyHistory.title') }}</h3>
          <p class="mt-0.5 text-xs text-slate-400">{{ $t('dashboard.energyHistory.hint') }}</p>
        </div>
        <EnergyTemperatureSection v-if="hasTemperature" :stats="data.stats" />
        <EnergyBatterySection v-if="hasBattery" :stats="data.stats" :grafana-url="grafanaUrl" />
      </section>
    </template>
  </div>
</template>
