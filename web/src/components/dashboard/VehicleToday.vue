<script setup lang="ts">
import LoadError from '@/components/LoadError.vue'
import UnavailableSections from '@/components/UnavailableSections.vue'
import { unavailableSections, type SectionName } from '@/utils/unavailableSections'
import { Car, ChevronRight, Users } from '@/icons'
import { useRefreshHandler } from '@/composables/usePullToRefresh'
import { ref, onMounted, watch, computed } from 'vue'
import { useVehicleStore } from '@/stores/vehicle'
import { isModuleEnabled } from '@/utils/vehicleModules'
import { api, type MaintenanceReminder, type MemberKmShare } from '@/services/api'

import TodayHero from '@/components/dashboard/TodayHero.vue'
import UpcomingList from '@/components/dashboard/UpcomingList.vue'
import DataQualityCard from '@/components/dashboard/DataQualityCard.vue'
import DriverShareList from '@/components/DriverShareList.vue'
import { buildLeaseSummary, currentMonthStats } from '@/utils/dashboard'
import { carpoolOwed } from '@/utils/upcoming'
import { todayHero } from '@/utils/todayHero'
import { yearOverview } from '@/utils/yearOverview'
import { monthKey } from '@/utils/reportingTime'
import YearOverview from '@/components/dashboard/YearOverview.vue'
import MonthDetailModal from '@/components/dashboard/MonthDetailModal.vue'
import { summarizeFittedTires } from '@/utils/tires'
import type { DataAlert } from '@/utils/dataAlerts'
import { formatAmount } from '@/currency'
import { formatPercent } from '@/utils/numbers'
import { t } from '@/i18n'

// The page of the present: loaded in a single BFF request (`GET /vehicles/:id/dashboard`).
const vehicleStore = useVehicleStore()
const vehicleId = computed(() => vehicleStore.activeVehicle?.id ?? '')
const tiresEnabled = computed(() => isModuleEnabled(vehicleStore.activeVehicle, 'tires'))
const carpoolsEnabled = computed(() => isModuleEnabled(vehicleStore.activeVehicle, 'carpools'))

const tco = ref<any | null>(null)
const selectedMonth = ref<any | null>(null)
const loading = ref(true)
const loadError = ref<string | null>(null)
const reminders = ref<MaintenanceReminder[]>([])
const dashboardTires = ref<any[]>([])
const dataAlerts = ref<DataAlert[]>([])
const carpoolSummary = ref<any | null>(null)
const batteryPercent = ref<number | null>(null)
const resaleValue = ref<number | null>(null)
const driverShares = ref<MemberKmShare[]>([])
const unavailable = ref<SectionName[]>([])

const mountedTires = computed(() => {
  const map: Record<string, any> = { FL: null, FR: null, RL: null, RR: null }
  for (const item of dashboardTires.value) {
    const pos = item?.tire?.current_position
    if (pos in map) map[pos] = item
  }
  return map
})

const tireSummary = computed(() => (tiresEnabled.value ? summarizeFittedTires(mountedTires.value) : summarizeFittedTires({})))
const hero = computed(() => {
  const month = currentMonthStats(tco.value?.monthly_costs, new Date(), tco.value?.current_month)
  return todayHero(month?.raw, vehicleStore.currency, tco.value?.monthly_costs)
})

const year = computed(() => yearOverview(tco.value?.monthly_costs, hero.value?.month ?? monthKey(new Date()), vehicleStore.currency))

const upcomingExtras = computed(() => {
  const lease = buildLeaseSummary(tco.value)
  return {
    carpoolOwed: carpoolOwed(carpoolSummary.value),
    lease: lease && { endDate: lease.endDate, remainingMonths: lease.remainingMonths, isEnded: lease.isEnded, isNotStarted: lease.isNotStarted },
  }
})

const vehicleSheetHint = computed(() => {
  if (batteryPercent.value !== null) return t('dashboard.sheets.batteryNow', { pct: formatPercent(batteryPercent.value, 0) })
  if (resaleValue.value !== null) return t('dashboard.sheets.resaleNow', { value: formatAmount(resaleValue.value, vehicleStore.currency, 0) })
  return t('dashboard.sheets.vehicleSheetHint')
})

async function loadDashboard(silent = false) {
  const id = vehicleId.value
  if (!id) {
    loading.value = false
    return
  }
  if (!silent) loading.value = true
  loadError.value = null
  try {
    const data = await api.getVehicleDashboard(id, {
      includeTires: tiresEnabled.value,
      includeCarpools: carpoolsEnabled.value,
    })
    if (id !== vehicleId.value) return
    unavailable.value = unavailableSections(data.unavailable)
    tco.value = data.tco ?? null
    reminders.value = data.reminders ?? []
    dashboardTires.value = data.tires ?? []
    dataAlerts.value = data.data_alerts ?? []
    carpoolSummary.value = data.carpool_summary ?? null
    batteryPercent.value = typeof data.battery_health_percent === 'number' ? data.battery_health_percent : null
    resaleValue.value = typeof data.resale_value === 'number' ? data.resale_value : null
    driverShares.value = data.driver_shares ?? []
  } catch (err) {
    console.error('Failed to load dashboard', err)
    loadError.value = (err as Error)?.message ?? ''
  } finally {
    loading.value = false
  }
}

useRefreshHandler(() => loadDashboard(true))

watch(
  () => [vehicleId.value, vehicleStore.lastSyncTimestamp, tiresEnabled.value, carpoolsEnabled.value],
  () => {
    void loadDashboard()
  },
)

onMounted(() => {
  void loadDashboard()
})
</script>

<template>
  <div class="space-y-6">
    <div v-if="loading" class="space-y-6 animate-pulse motion-reduce:animate-none" data-testid="today-skeleton">
      <div class="card p-5 space-y-3">
        <div class="h-3 w-44 bg-slate-800 rounded"></div>
        <div class="h-10 w-40 bg-slate-800 rounded"></div>
        <div class="h-2 w-full bg-slate-800/60 rounded-full"></div>
        <div class="h-3 w-56 max-w-full bg-slate-800/60 rounded"></div>
      </div>
      <div class="card divide-y divide-slate-800/70">
        <div v-for="i in 2" :key="i" class="flex items-center gap-3 p-4">
          <div class="h-10 w-10 shrink-0 bg-slate-800 rounded-xl"></div>
          <div class="space-y-2 min-w-0">
            <div class="h-4 w-32 bg-slate-800 rounded"></div>
            <div class="h-3 w-44 max-w-full bg-slate-800/60 rounded"></div>
          </div>
        </div>
      </div>
      <div class="h-16 w-full bg-slate-900 rounded-2xl"></div>
    </div>

    <LoadError v-else-if="loadError !== null" :message="loadError" @retry="loadDashboard()" />

    <div v-else class="space-y-4 sm:space-y-6 lg:grid lg:grid-cols-5 lg:items-start lg:gap-6 lg:space-y-0">
      <UnavailableSections class="lg:col-span-5" :sections="unavailable" @retry="loadDashboard(true)" />
      <div class="space-y-4 sm:space-y-6 lg:col-span-3" data-testid="today-figures">
        <TodayHero v-if="hero" :hero="hero" />
        <YearOverview v-if="year" :overview="year" :monthly-costs="tco?.monthly_costs || []" @open-month="selectedMonth = $event" />
      </div>
      <div class="space-y-4 sm:space-y-6 lg:col-span-2" data-testid="today-side">
        <UpcomingList :reminders="reminders" :tires="tireSummary" :extras="upcomingExtras" :unavailable="unavailable.includes('reminders')" :can-edit="vehicleStore.canEdit" />
        <DataQualityCard :tco="tco" :vehicle-id="vehicleId" :initial-alerts="dataAlerts" />

        <!-- A share between drivers needs at least two of them -->
        <section v-if="driverShares.length > 1" class="card p-5 space-y-3" data-testid="driver-shares">
          <div>
            <h2 class="flex items-center gap-2 text-sm font-bold text-white">
              <Users class="h-4 w-4 text-slate-300" aria-hidden="true" />
              {{ $t('dashboard.driverShares.title') }}
            </h2>
            <p class="mt-0.5 text-xs text-slate-400">{{ $t('dashboard.driverShares.subtitle') }}</p>
          </div>
          <DriverShareList :shares="driverShares" />
        </section>

        <router-link v-if="vehicleStore.activeVehicle" to="/vehicle" class="flex w-full items-center gap-3 card px-4 py-3 transition-colors active:bg-slate-800/60">
          <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-800 text-slate-300"><Car class="h-5 w-5" aria-hidden="true" /></span>
          <span class="min-w-0 flex-1">
            <span class="block text-sm font-semibold text-white">{{ $t('dashboard.sheets.vehicleSheet') }}</span>
            <span class="block truncate text-xs text-slate-400">{{ vehicleSheetHint }}</span>
          </span>
          <ChevronRight class="h-5 w-5 shrink-0 text-slate-500" aria-hidden="true" />
        </router-link>
      </div>
    </div>

    <MonthDetailModal v-model:month="selectedMonth" :monthly-costs="tco?.monthly_costs || []" />
  </div>
</template>
