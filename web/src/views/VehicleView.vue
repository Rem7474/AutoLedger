<script setup lang="ts">
import { Bell, BatteryCharging, ClipboardList, Disc, FileText, Gauge, Pencil, Plug, Scale, SlidersHorizontal, TrendingDown, Users, Car } from '@/icons'
import { computed, onMounted, ref, watch } from 'vue'
import PageHeader from '@/components/PageHeader.vue'
import VehicleTile from '@/components/vehicle/VehicleTile.vue'
import SheetRow from '@/components/SheetRow.vue'
import LoadError from '@/components/LoadError.vue'
import UnavailableSections from '@/components/UnavailableSections.vue'
import { unavailableSections, type SectionName } from '@/utils/unavailableSections'
import BatteryHealthCard from '@/components/dashboard/BatteryHealthCard.vue'
import ResaleValueCard from '@/components/dashboard/ResaleValueCard.vue'
import LeaseContractCard from '@/components/dashboard/LeaseContractCard.vue'
import VehicleFormModal from '@/components/vehicles/VehicleFormModal.vue'
import OwnershipWizardModal from '@/components/vehicles/OwnershipWizardModal.vue'
import VehicleMembersModal from '@/components/vehicles/VehicleMembersModal.vue'
import VehicleDataSourcesModal from '@/components/vehicles/VehicleDataSourcesModal.vue'
import { useVehicleStore } from '@/stores/vehicle'
import { OPTIONAL_MODULES, disabledModulesOf, isModuleEnabled, type OptionalModule } from '@/utils/vehicleModules'
import { api } from '@/services/api'
import { t } from '@/i18n'
import { formatDistance } from '@/units'
import { formatAmount } from '@/currency'
import { formatPercent } from '@/utils/numbers'
import { summarizeFittedTires, wearAndRemaining } from '@/utils/tires'
import { nextDueReminder } from '@/utils/dashboard'
import { vehicleSheetGroups, type VehicleSheetEntry } from '@/utils/vehicleSheet'
import { useConfirm } from '@/composables/useConfirm'
import { useRefreshHandler } from '@/composables/usePullToRefresh'

// The sheet of the active vehicle: its odometer on top, then what is recorded about it, one line each. Each line opens
// the screen that already exists at its own address, and the system Back comes back here.
const vehicleStore = useVehicleStore()
const { showAlert } = useConfirm()
const vehicle = computed(() => vehicleStore.activeVehicle)
const disabledModules = computed(() => disabledModulesOf(vehicle.value))
const modulesHint = computed(() => {
  const count = disabledModules.value.length
  return count > 0 ? t('vehicles.vehicleView.modulesDisabledCount', { count }, count) : t('vehicles.vehicleView.modulesAllActive')
})
const isOwner = computed(() => !vehicle.value?.role || vehicle.value.role === 'OWNER')

const reminders = ref<any[]>([])
const ownership = ref<any | null>(null)
const tco = ref<any | null>(null)
const batteryPercent = ref<number | null>(null)
const resaleValue = ref<number | null>(null)
// Bumped when a battery reading changes: the resale estimate depends on the health
const resaleRefresh = ref(0)
const sheetTires = ref<any[]>([])
const unavailable = ref<SectionName[]>([])
const loadError = ref<string | null>(null)
// Not known: saying the contract is missing would invite to enter it again over the recorded one
const ownershipUnknown = computed(() => loadError.value !== null || unavailable.value.includes('ownership'))
const mountedTires = computed(() => {
  const map: Record<string, any> = { FL: null, FR: null, RL: null, RR: null }
  for (const item of sheetTires.value) {
    const pos = item?.tire?.current_position
    if (pos in map) map[pos] = item
  }
  return map
})
const hasMountedTires = computed(() => Object.values(mountedTires.value).some(Boolean))

async function load() {
  const v = vehicle.value
  if (!v) return
  const sheet = await api.getVehicleSheet(v.id, { includeTires: isModuleEnabled(v, 'tires') }).catch((err: Error) => err)
  if (v.id !== vehicle.value?.id) return
  loadError.value = sheet instanceof Error ? sheet.message : null
  if (sheet instanceof Error) return
  unavailable.value = unavailableSections(sheet.unavailable)
  reminders.value = sheet.reminders ?? []
  ownership.value = sheet.ownership ?? null
  tco.value = sheet.tco ?? null
  batteryPercent.value = typeof sheet.battery_health_percent === 'number' ? sheet.battery_health_percent : null
  resaleValue.value = typeof sheet.resale_value === 'number' ? sheet.resale_value : null
  sheetTires.value = sheet.tires ?? []
}
onMounted(load)
watch([() => vehicle.value?.id, resaleRefresh, () => isModuleEnabled(vehicle.value, 'tires')], load)
useRefreshHandler(async () => {
  await vehicleStore.fetchVehicles()
  await load()
})

const nextService = computed(() => {
  if (unavailable.value.includes('reminders')) return t('dashboard.unavailable.row')
  const next = nextDueReminder(reminders.value)
  if (!next) return null
  const left = next.reminder.remaining_km
  return left != null ? t('vehicles.vehicleView.nextServiceIn', { title: next.reminder.title, distance: formatDistance(left) }) : next.reminder.title
})

// The most worn tire, said once in words; no state colour on the line, the colour is on the tires screen
const tiresDetail = computed(() => {
  if (unavailable.value.includes('tires')) return t('dashboard.unavailable.row')
  if (!hasMountedTires.value) return null
  const worn = summarizeFittedTires(mountedTires.value).mostWorn
  if (!worn) return null
  const { worn: used, left } = wearAndRemaining(worn.pct)
  return t('tires.tireSetSummary.wornAndLeft', { worn: formatPercent(used, 0), left: formatPercent(left, 0) })
})
const batteryHint = computed(() => (batteryPercent.value === null ? t('dashboard.sheets.batteryHint') : t('dashboard.sheets.batteryNow', { pct: formatPercent(batteryPercent.value, 0) })))
const resaleHint = computed(() => (resaleValue.value === null ? t('dashboard.sheets.resaleHint') : t('dashboard.sheets.resaleNow', { value: formatAmount(resaleValue.value, vehicleStore.currency, 0) })))

// The lines of the three groups; each tile asks whether it is in the list for this vehicle and this role
const shown = computed(() => {
  const g = vehicleSheetGroups({
    charges: vehicleStore.capabilities.charges,
    refuels: vehicleStore.capabilities.refuels,
    isOwner: isOwner.value,
    canEdit: vehicleStore.canEdit,
    hasTco: !!tco.value,
    vehicleCount: vehicleStore.vehicles.length,
    disabledModules: disabledModules.value,
  })
  return new Set<VehicleSheetEntry>([...g.follow, ...g.ownership, ...g.settings])
})
const shows = (entry: VehicleSheetEntry) => shown.value.has(entry)

async function toggleModule(mod: OptionalModule, box: HTMLInputElement) {
  const enabled = box.checked
  try {
    await vehicleStore.setModuleEnabled(vehicle.value!.id, mod, enabled)
  } catch (err) {
    box.checked = !enabled
    void showAlert(t('common.errorWithMessage', { message: (err as Error).message }), t('shell.confirm.error'), 'danger')
  }
}

const showEdit = ref(false)
const showOwnership = ref(false)
const showMembers = ref(false)
async function openOwnership() {
  if (ownershipUnknown.value) await load()
  if (!ownershipUnknown.value) showOwnership.value = true
}
const showSources = ref(false)
async function onSaved() {
  await vehicleStore.fetchVehicles()
}
</script>

<template>
  <div v-if="vehicle" class="space-y-6">
    <PageHeader :title="vehicle.name" :icon="Car">{{ $t(`vehicles.powertrains.${vehicle.powertrain}`) }}</PageHeader>

    <LoadError v-if="loadError !== null" :message="loadError" @retry="load" />
    <UnavailableSections v-else :sections="unavailable" @retry="load" />

    <!-- The odometer, and the way to record a reading -->
    <div class="card flex items-center gap-3 px-4 py-4">
      <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-800 text-rose-400"><Gauge class="h-5 w-5" aria-hidden="true" /></span>
      <div class="min-w-0 flex-1">
        <p class="text-xs font-semibold text-slate-400">{{ $t('shell.nav.odometer') }}</p>
        <p class="text-2xl font-extrabold text-white">{{ formatDistance(vehicle.current_odometer || 0) }}</p>
      </div>
      <router-link v-if="vehicleStore.canEdit" to="/odometer" class="btn btn-secondary tap-text">{{ $t('vehicles.vehicleView.record') }}</router-link>
    </div>

    <div class="grid grid-cols-1 items-start gap-x-6 gap-y-5 lg:grid-cols-2">
      <section aria-labelledby="vehicle-group-follow" class="space-y-2">
        <h2 id="vehicle-group-follow" class="px-1 text-xs font-semibold uppercase tracking-wide text-slate-400">{{ $t('vehicles.vehicleView.groups.follow') }}</h2>
        <VehicleTile v-if="shows('maintenance')" :icon="Bell" :title="$t('vehicles.vehicleView.maintenance')" :detail="nextService" to="/maintenance" />
        <VehicleTile v-if="shows('tires')" :icon="Disc" :title="$t('shell.nav.tires')" :detail="tiresDetail" to="/tires" />
        <VehicleTile v-if="shows('readings')" :icon="ClipboardList" :title="$t('vehicles.vehicleView.readings')" to="/odometer" />
      </section>

      <section aria-labelledby="vehicle-group-ownership" class="space-y-2">
        <h2 id="vehicle-group-ownership" class="px-1 text-xs font-semibold uppercase tracking-wide text-slate-400">{{ $t('vehicles.vehicleView.groups.ownership') }}</h2>
        <SheetRow v-if="shows('battery')" v-slot="{ bare }" :title="$t('dashboard.sheets.battery')" :hint="batteryHint" :icon="BatteryCharging">
          <BatteryHealthCard :vehicle-id="vehicle.id" :bare="bare" @updated="resaleRefresh++" />
        </SheetRow>
        <SheetRow v-if="shows('resale')" v-slot="{ bare }" :title="$t('dashboard.sheets.resale')" :hint="resaleHint" :icon="TrendingDown">
          <ResaleValueCard :vehicle-id="vehicle.id" :has-battery="vehicleStore.capabilities.charges" :refresh-key="resaleRefresh" :bare="bare" />
        </SheetRow>
        <LeaseContractCard v-if="shows('lease')" :tco="tco" />
        <VehicleTile v-if="shows('contract')" :icon="FileText" :title="$t('vehicles.vehicleView.contract')" :detail="ownershipUnknown ? $t('dashboard.unavailable.row') : ownership ? null : $t('vehicles.vehicleView.contractMissing')" @click="openOwnership" />
        <VehicleTile v-if="shows('comparison')" :icon="Scale" :title="$t('shell.nav.comparison')" to="/comparison" />
      </section>

      <section aria-labelledby="vehicle-group-settings" class="space-y-2 lg:col-span-2">
        <h2 id="vehicle-group-settings" class="px-1 text-xs font-semibold uppercase tracking-wide text-slate-400">{{ $t('vehicles.vehicleView.groups.settings') }}</h2>
        <div class="grid grid-cols-1 items-start gap-2 lg:grid-cols-2">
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
                  :checked="isModuleEnabled(vehicle, mod)"
                  @change="toggleModule(mod, $event.target as HTMLInputElement)"
                />
              </label>
            </div>
          </SheetRow>
          <VehicleTile v-if="shows('edit')" :icon="Pencil" :title="$t('vehicles.vehicleView.edit')" @click="showEdit = true" />
          <VehicleTile v-if="shows('manage')" :icon="Car" :title="$t('vehicles.vehicleView.manage')" to="/vehicles" />
        </div>
      </section>
    </div>

    <VehicleFormModal v-model:open="showEdit" :editing="vehicle" @saved="onSaved" />
    <OwnershipWizardModal v-model:open="showOwnership" :vehicle="vehicle" :ownership="ownership" @saved="(o: any) => { ownership = o; vehicleStore.lastSyncTimestamp = Date.now() }" @deleted="() => { ownership = null; vehicleStore.lastSyncTimestamp = Date.now() }" />
    <VehicleMembersModal v-model:open="showMembers" :vehicle="vehicle" />
    <VehicleDataSourcesModal v-model:open="showSources" :vehicle="vehicle" @saved="onSaved" />
  </div>
</template>
