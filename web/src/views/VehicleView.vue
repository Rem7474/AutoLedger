<script setup lang="ts">
import { Bell, BatteryCharging, ClipboardList, Coins, Disc, FileText, Gauge, Pencil, Plug, Scale, SlidersHorizontal, TrendingDown, Users, Zap, Activity, Car } from '@/icons'
import { computed, onMounted, ref, watch } from 'vue'
import PageHeader from '@/components/PageHeader.vue'
import VehicleTile from '@/components/vehicle/VehicleTile.vue'
import SheetRow from '@/components/SheetRow.vue'
import BatteryHealthCard from '@/components/dashboard/BatteryHealthCard.vue'
import ResaleValueCard from '@/components/dashboard/ResaleValueCard.vue'
import HybridShareCard from '@/components/vehicle/HybridShareCard.vue'
import ModalShell from '@/components/ModalShell.vue'
import TariffPlansPanel from '@/components/tariffs/TariffPlansPanel.vue'
import LeaseContractCard from '@/components/dashboard/LeaseContractCard.vue'
import TcoDetailsList from '@/components/dashboard/TcoDetailsList.vue'
import VehicleFormModal from '@/components/vehicles/VehicleFormModal.vue'
import OwnershipWizardModal from '@/components/vehicles/OwnershipWizardModal.vue'
import VehicleMembersModal from '@/components/vehicles/VehicleMembersModal.vue'
import VehicleDataSourcesModal from '@/components/vehicles/VehicleDataSourcesModal.vue'
import { useVehicleStore } from '@/stores/vehicle'
import { OPTIONAL_MODULES, usePreferencesStore } from '@/stores/preferences'
import { api } from '@/services/api'
import { t } from '@/i18n'
import { formatDistance } from '@/units'
import { formatAmount } from '@/currency'
import { formatPercent } from '@/utils/numbers'
import { fmt, perUnit } from '@/components/dashboard/energyStats'
import { distanceUnit, formatFuelConsumptionValue, fuelConsumptionUnit, perDistance } from '@/units'
import { fuelConsumptionFigures } from '@/utils/fuelConsumption'
import { hybridShareHint, sharePercent, type HybridShare } from '@/utils/hybridShare'
import { summarizeFittedTires, wearAndRemaining } from '@/utils/tires'
import { useTireList } from '@/composables/useTireList'
import { nextDueReminder } from '@/utils/dashboard'
import { vehicleSheetGroups, type VehicleSheetEntry } from '@/utils/vehicleSheet'
import { useRefreshHandler } from '@/composables/usePullToRefresh'

// The sheet of the active vehicle: its odometer on top, then what is recorded about it, one line each. Each line opens
// the screen that already exists at its own address, and the system Back comes back here.
const vehicleStore = useVehicleStore()
const prefs = usePreferencesStore()
const vehicle = computed(() => vehicleStore.activeVehicle)
const disabledModules = computed(() => prefs.disabledModulesFor(vehicle.value?.id))
const modulesHint = computed(() => {
  const count = disabledModules.value.length
  return count > 0 ? t('vehicles.vehicleView.modulesDisabledCount', { count }, count) : t('vehicles.vehicleView.modulesAllActive')
})
const isOwner = computed(() => !vehicle.value?.role || vehicle.value.role === 'OWNER')

const reminders = ref<any[]>([])
const ownership = ref<any | null>(null)
const tco = ref<any | null>(null)
const consumption = ref<number | null>(null)
const fuelFigures = ref<ReturnType<typeof fuelConsumptionFigures>>(null)
const batteryPercent = ref<number | null>(null)
const resaleValue = ref<number | null>(null)
// The electric share of a hybrid, for the line that opens its card
const hybridShare = ref<HybridShare | null>(null)
const isHybrid = computed(() => vehicleStore.capabilities.charges && vehicleStore.capabilities.refuels)
// Bumped when a battery reading changes: the resale estimate depends on the health
const resaleRefresh = ref(0)
const { mountedTires, hasMountedTires, loadTires } = useTireList()
async function load() {
  const v = vehicle.value
  if (!v) return
  if (prefs.isModuleEnabled(v.id, 'tires')) void loadTires(true)
  const [r, o, c, health, residual, energy, fuel, share] = await Promise.all([
    api.getReminders(v.id).catch(() => []),
    isOwner.value ? api.getOwnership(v.id).catch(() => null) : Promise.resolve(null),
    api.getTCO(v.id).catch(() => null),
    vehicleStore.capabilities.charges ? api.getBatteryHealth(v.id).catch(() => null) : Promise.resolve(null),
    api.getResidualValue(v.id, { km_share: 0.5, health_weight: 1 }).catch(() => null),
    vehicleStore.capabilities.charges ? api.getEnergyStats(v.id).catch(() => null) : Promise.resolve(null),
    !vehicleStore.capabilities.charges && vehicleStore.capabilities.refuels ? api.getFuelLogs(v.id).catch(() => null) : Promise.resolve(null),
    isHybrid.value ? api.getHybridShare(v.id).catch(() => null) : Promise.resolve(null),
  ])
  if (v.id !== vehicle.value?.id) return
  reminders.value = r
  ownership.value = o
  tco.value = c
  const kwh100 = perUnit(energy?.summary?.consumption_kwh_100km)
  consumption.value = typeof kwh100 === 'number' && kwh100 > 0 ? kwh100 : null
  fuelFigures.value = fuelConsumptionFigures(fuel)
  hybridShare.value = share
  batteryPercent.value = typeof health?.health_percent === 'number' ? health.health_percent : null
  resaleValue.value = typeof residual?.current_value === 'number' ? residual.current_value : null
}
onMounted(load)
watch([() => vehicle.value?.id, resaleRefresh], load)
useRefreshHandler(async () => {
  await vehicleStore.fetchVehicles()
  await load()
})

const nextService = computed(() => {
  const next = nextDueReminder(reminders.value)
  if (!next) return null
  const left = next.reminder.remaining_km
  return left != null ? t('vehicles.vehicleView.nextServiceIn', { title: next.reminder.title, distance: formatDistance(left) }) : next.reminder.title
})

// The most worn tire, said once in words; no state colour on the line, the colour is on the tires screen
const tiresDetail = computed(() => {
  if (!hasMountedTires.value) return null
  const worn = summarizeFittedTires(mountedTires.value).mostWorn
  if (!worn) return null
  const { worn: used, left } = wearAndRemaining(worn.pct)
  return t('tires.tireSetSummary.wornAndLeft', { worn: formatPercent(used, 0), left: formatPercent(left, 0) })
})
// An electric or hybrid vehicle says its kWh per 100; a combustion one its litres per 100 and what they cost, from the fill-ups
const consumptionDetail = computed(() => {
  if (vehicleStore.capabilities.charges) return consumption.value === null ? null : `${fmt(consumption.value, 1)} kWh/100 ${distanceUnit()}`
  const figures = fuelFigures.value
  if (!figures) return t('vehicles.vehicleView.consumptionFuelEmpty')
  const consumptionText = `${formatFuelConsumptionValue(figures.litresPer100, 1)} ${fuelConsumptionUnit()}`
  if (figures.costPer100 === null) return consumptionText
  const cost = `${formatAmount(perDistance(figures.costPer100), vehicleStore.currency, 2)} / 100 ${distanceUnit()}`
  return t('vehicles.vehicleView.consumptionFuel', { consumption: consumptionText, cost })
})
const hybridHint = computed(() => {
  const kind = hybridShareHint(hybridShare.value)
  if (kind === 'accepted') return t('vehicles.hybridShare.rowAccepted', { percent: sharePercent(hybridShare.value?.accepted.electric_share ?? 0) })
  if (kind === 'suggested') return t('vehicles.hybridShare.rowSuggested', { percent: sharePercent(hybridShare.value?.suggested_electric_share ?? 0) })
  return t('vehicles.hybridShare.rowNone')
})
const batteryHint = computed(() => (batteryPercent.value === null ? t('dashboard.sheets.batteryHint') : t('dashboard.sheets.batteryNow', { pct: formatPercent(batteryPercent.value, 0) })))
const resaleHint = computed(() => (resaleValue.value === null ? t('dashboard.sheets.resaleHint') : t('dashboard.sheets.resaleNow', { value: formatAmount(resaleValue.value, vehicleStore.currency, 0) })))

// The lines of the three groups; each tile asks whether it is in the list for this vehicle and this role
const shown = computed(() => {
  const g = vehicleSheetGroups({
    charges: vehicleStore.capabilities.charges,
    refuels: vehicleStore.capabilities.refuels,
    isOwner: isOwner.value,
    hasTco: !!tco.value,
    vehicleCount: vehicleStore.vehicles.length,
    disabledModules: disabledModules.value,
  })
  return new Set<VehicleSheetEntry>([...g.follow, ...g.ownership, ...g.settings])
})
const shows = (entry: VehicleSheetEntry) => shown.value.has(entry)

const showTariffs = ref(false)
const showEdit = ref(false)
const showOwnership = ref(false)
const showMembers = ref(false)
const showSources = ref(false)
async function onSaved() {
  await vehicleStore.fetchVehicles()
}
</script>

<template>
  <div v-if="vehicle" class="space-y-5">
    <PageHeader :title="vehicle.name" :icon="Car">{{ $t(`vehicles.powertrains.${vehicle.powertrain}`) }}</PageHeader>

    <!-- The odometer, and the way to record a reading -->
    <div class="card flex items-center gap-3 px-4 py-4">
      <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-800 text-rose-400"><Gauge class="h-5 w-5" aria-hidden="true" /></span>
      <div class="min-w-0 flex-1">
        <p class="text-xs font-semibold text-slate-400">{{ $t('shell.nav.odometer') }}</p>
        <p class="text-2xl font-extrabold text-white">{{ formatDistance(vehicle.current_odometer || 0) }}</p>
      </div>
      <router-link v-if="vehicleStore.canEdit" to="/odometer" class="btn btn-secondary tap-text">{{ $t('vehicles.vehicleView.record') }}</router-link>
    </div>

    <div class="grid items-start gap-x-6 gap-y-5 lg:grid-cols-2">
      <section aria-labelledby="vehicle-group-follow" class="space-y-2">
        <h2 id="vehicle-group-follow" class="px-1 text-xs font-semibold uppercase tracking-wide text-slate-400">{{ $t('vehicles.vehicleView.groups.follow') }}</h2>
        <VehicleTile v-if="shows('maintenance')" :icon="Bell" :title="$t('vehicles.vehicleView.maintenance')" :detail="nextService" to="/maintenance?tab=REMINDERS" />
        <VehicleTile v-if="shows('consumption')" :icon="Activity" :title="$t('vehicles.vehicleView.consumption')" :detail="consumptionDetail" to="/consumption" />
        <VehicleTile v-if="shows('tires')" :icon="Disc" :title="$t('shell.nav.tires')" :detail="tiresDetail" to="/tires" />
        <VehicleTile v-if="shows('readings')" :icon="ClipboardList" :title="$t('vehicles.vehicleView.readings')" to="/odometer" />
      </section>

      <section aria-labelledby="vehicle-group-ownership" class="space-y-2">
        <h2 id="vehicle-group-ownership" class="px-1 text-xs font-semibold uppercase tracking-wide text-slate-400">{{ $t('vehicles.vehicleView.groups.ownership') }}</h2>
        <SheetRow v-if="shows('battery')" v-slot="{ bare }" :title="$t('dashboard.sheets.battery')" :hint="batteryHint" :icon="BatteryCharging">
          <BatteryHealthCard :vehicle-id="vehicle.id" :bare="bare" @updated="resaleRefresh++" />
        </SheetRow>
        <SheetRow v-if="shows('hybridShare')" v-slot="{ bare }" :title="$t('vehicles.hybridShare.row')" :hint="hybridHint" :icon="Zap">
          <HybridShareCard :vehicle-id="vehicle.id" :can-edit="vehicleStore.canEdit" :bare="bare" @saved="load" />
        </SheetRow>
        <SheetRow v-if="shows('resale')" v-slot="{ bare }" :title="$t('dashboard.sheets.resale')" :hint="resaleHint" :icon="TrendingDown">
          <ResaleValueCard :vehicle-id="vehicle.id" :has-battery="vehicleStore.capabilities.charges" :refresh-key="resaleRefresh" :bare="bare" />
        </SheetRow>
        <LeaseContractCard v-if="shows('lease')" :tco="tco" />
        <SheetRow v-if="shows('totals')" v-slot="{ bare }" :title="$t('dashboard.sheets.totals')" :hint="$t('dashboard.sheets.totalsHint')" :icon="Coins">
          <TcoDetailsList :class="bare ? '' : 'p-4'" :tco="tco" />
        </SheetRow>
        <VehicleTile v-if="shows('contract')" :icon="FileText" :title="$t('vehicles.vehicleView.contract')" :detail="ownership ? null : $t('vehicles.vehicleView.contractMissing')" @click="showOwnership = true" />
        <VehicleTile v-if="shows('comparison')" :icon="Scale" :title="$t('shell.nav.comparison')" to="/comparison" />
      </section>

      <section aria-labelledby="vehicle-group-settings" class="space-y-2 lg:col-span-2">
        <h2 id="vehicle-group-settings" class="px-1 text-xs font-semibold uppercase tracking-wide text-slate-400">{{ $t('vehicles.vehicleView.groups.settings') }}</h2>
        <div class="grid items-start gap-2 lg:grid-cols-2">
          <VehicleTile v-if="shows('homeCharging')" :icon="Zap" :title="$t('vehicles.vehicleView.homeCharging')" :detail="$t('vehicles.vehicleView.homeChargingHint')" @click="showTariffs = true" />
          <VehicleTile v-if="shows('dataSources')" :icon="Plug" :title="$t('vehicles.vehicleView.dataSources')" @click="showSources = true" />
          <VehicleTile v-if="shows('sharing')" :icon="Users" :title="$t('vehicles.vehicleView.sharing')" @click="showMembers = true" />
          <SheetRow v-if="shows('modules')" :title="$t('vehicles.vehicleView.modules')" :hint="modulesHint" :icon="SlidersHorizontal">
            <div class="space-y-3">
              <p class="text-xs text-slate-400">{{ $t('vehicles.vehicleView.modulesIntro') }}</p>
              <label
                v-for="mod in OPTIONAL_MODULES"
                :key="mod"
                class="flex min-h-12 cursor-pointer items-center justify-between gap-4 rounded-xl bg-slate-800 px-3.5 py-2.5"
              >
                <span class="min-w-0">
                  <span class="block text-sm font-medium text-white">{{ $t(`shell.nav.${mod}`) }}</span>
                  <span class="block text-xs text-slate-400">{{ $t(`vehicles.vehicleView.moduleHints.${mod}`) }}</span>
                </span>
                <input
                  type="checkbox"
                  role="switch"
                  class="h-5 w-9 shrink-0 cursor-pointer appearance-none rounded-full bg-slate-700 transition-colors checked:bg-rose-500 relative before:absolute before:left-0.5 before:top-0.5 before:h-4 before:w-4 before:rounded-full before:bg-white before:transition-transform checked:before:translate-x-4"
                  :checked="prefs.isModuleEnabled(vehicle.id, mod)"
                  @change="prefs.setModuleEnabled(vehicle.id, mod, ($event.target as HTMLInputElement).checked)"
                />
              </label>
            </div>
          </SheetRow>
          <VehicleTile v-if="shows('edit')" :icon="Pencil" :title="$t('vehicles.vehicleView.edit')" @click="showEdit = true" />
          <VehicleTile v-if="shows('manage')" :icon="Car" :title="$t('vehicles.vehicleView.manage')" to="/vehicles" />
        </div>
      </section>
    </div>

    <ModalShell v-model:open="showTariffs" :title="$t('tariffs.editor.title')" :icon="Zap" size="lg">
      <TariffPlansPanel />
    </ModalShell>
    <VehicleFormModal v-model:open="showEdit" :editing="vehicle" @saved="onSaved" />
    <OwnershipWizardModal v-model:open="showOwnership" :vehicle="vehicle" :ownership="ownership" @saved="(o: any) => { ownership = o; vehicleStore.lastSyncTimestamp = Date.now() }" @deleted="() => { ownership = null; vehicleStore.lastSyncTimestamp = Date.now() }" />
    <VehicleMembersModal v-model:open="showMembers" :vehicle="vehicle" />
    <VehicleDataSourcesModal v-model:open="showSources" :vehicle="vehicle" @saved="onSaved" />
  </div>
</template>
