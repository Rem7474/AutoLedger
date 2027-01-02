<script setup lang="ts">
import { t } from '@/i18n'
import { computed, ref, watch } from 'vue'
import { defaultDriver } from '@/utils/vehicles'
import { useRouter } from 'vue-router'
import { useVehicleStore } from '@/stores/vehicle'
import { usePreferencesStore } from '@/stores/preferences'
import { api, type VehiclePerson } from '@/services/api'
import { useConfirm } from '@/composables/useConfirm'
import { Layers, MapPin, ExternalLink, Users, Coins, AlertTriangle, Pencil, ArrowLeft, User } from '@/icons'
import { teslamateDriveUrl as buildTeslamateDriveUrl } from '@/utils/drives'
import { formatDayTime } from '@/utils/dates'
import { buildDriveBreakdown } from '@/utils/costBreakdown'
import { formatAmount } from '@/currency'
import { formatQuantity } from '@/utils/numbers'
import CostDonut from '@/components/costs/CostDonut.vue'
import ModalShell from '@/components/ModalShell.vue'
import DetailDeleteButton from '@/components/DetailDeleteButton.vue'
import CostTotalBar from '@/components/CostTotalBar.vue'
import { distanceUnit, formatDistance, formatPerDistanceValue, formatVolume, kmToDisplayDistance, speedUnit } from '@/units'
import { formatCostPerDistance } from '@/utils/costPerDistance'
import DriveCostLegs from '@/components/drives/DriveCostLegs.vue'
import DriveCostCarpools from '@/components/drives/DriveCostCarpools.vue'
import DriveCostRows from '@/components/drives/DriveCostRows.vue'
import DriveCostTolls from '@/components/drives/DriveCostTolls.vue'

// Cost breakdown of a drive, or of a trip group (drive.is_trip_group, whose drives are tripDriveIds), with its
// expenses (edit, delete, add a toll) and the toll detection. A detected trip that is not created yet
// (drive.is_suggestion) is shown read-only, with a button to create it. refreshDrive reloads the drives list and returns the
// refreshed drive so the breakdown follows the server-side costs.
const props = defineProps<{
  vehicleId: string
  tripDriveIds: string[]
  tripLegs: any[]
  startWithTollEntry: boolean
  // Set when the drive was opened from another detail (a carpool): the header then offers a way back to it
  backLabel?: string
  // The page that can edit and delete the drive (a manual one) listens to `edit` and `delete`; elsewhere the detail offers neither
  manageable?: boolean
  // The leg shown belongs to a trip (the page knows its trips): the detail then offers to take it out of that trip
  inTrip?: boolean
  refreshDrive: (driveId: string) => Promise<any | null>
}>()
const emit = defineEmits<{
  'toggle-tag': [drive: any, tag: string]
  'create-trip': [suggestion: any]
  'dismiss-trip': [suggestion: any]
  'edit-trip': [trip: any]
  carpool: [options: { driveIds?: string[]; tripGroupId?: string }]
  back: []
  edit: [drive: any]
  delete: [drive: any]
  'delete-trip': [trip: any]
  'remove-from-trip': [drive: any]
}>()
const open = defineModel<boolean>('open', { required: true })
const selectedCostDrive = defineModel<any | null>('drive', { required: true })
const router = useRouter()
const vehicleStore = useVehicleStore()
const prefs = usePreferencesStore()
const { showAlert } = useConfirm()
const formatDate = formatDayTime
const breakdown = computed(() => buildDriveBreakdown(selectedCostDrive.value?.costs, Number(selectedCostDrive.value?.distance_km) || 0))
const vehicleCurrency = computed(() => vehicleStore.currency)
// Only a drive entered by hand can be edited or deleted: the ones synced from TeslaMate follow their source
const canManage = computed(() => !!props.manageable && vehicleStore.canEdit && !!selectedCostDrive.value?.is_manual && !selectedCostDrive.value?.is_trip_group && !selectedCostDrive.value?.is_suggestion)
// A trip group is edited and deleted from its detail too, by a user who can edit; the page that lists the trips handles both
const canManageTrip = computed(() => !!props.manageable && vehicleStore.canEdit && !!selectedCostDrive.value?.is_trip_group && !selectedCostDrive.value?.is_suggestion)
const canRemoveFromTrip = computed(() => !!props.manageable && !!props.inTrip && vehicleStore.canEdit && !selectedCostDrive.value?.is_trip_group && !selectedCostDrive.value?.is_suggestion)
const teslamateDriveUrl = (d: any) => buildTeslamateDriveUrl(vehicleStore.activeVehicle, d)

// A trip shows its legs and carpools; opening a leg keeps the trip to come back to
const parentTrip = ref<any | null>(null)
const tripCarpools = ref<any[]>([])

async function loadTripCarpools(tripId: string) {
  tripCarpools.value = []
  if (!props.vehicleId) return
  try {
    const res = await api.getCarpools(props.vehicleId, { tripGroupId: tripId, limit: 100 })
    tripCarpools.value = res.trips || []
  } catch {
    tripCarpools.value = []
  }
}


function openLeg(leg: any) {
  parentTrip.value = selectedCostDrive.value
  selectedCostDrive.value = leg
}

async function backToTrip() {
  const trip = parentTrip.value
  if (!trip) return
  parentTrip.value = null
  selectedCostDrive.value = trip
  const refreshed = await props.refreshDrive(trip.id)
  if (refreshed) selectedCostDrive.value = refreshed
}

function openCarpool(carpoolId: string) {
  open.value = false
  router.push({ path: '/drives', query: { tab: 'CARPOOLS', open: carpoolId } })
}

// The carpools the drive takes part in, as the drives list returns them
const driveCarpools = computed<any[]>(() => (selectedCostDrive.value?.is_trip_group ? [] : selectedCostDrive.value?.carpools || []))

watch(open, (isOpen) => {
  const drive = selectedCostDrive.value
  if (!isOpen) parentTrip.value = null
  if (!isOpen || !drive) return
  if (drive.is_trip_group) {
    if (!drive.is_suggestion) void loadTripCarpools(drive.id)
    return
  }
  void loadVehiclePeople()
})


const vehiclePeople = ref<VehiclePerson[]>([])
const defaultDriverOption = computed(() => {
  const d = defaultDriver(vehiclePeople.value, vehicleStore.activeVehicle?.default_driver_id)
  return d ? t('drives.defaultDriver', { name: d.name }) : t('drives.unassignedDriver')
})

async function loadVehiclePeople() {
  if (!props.vehicleId) return
  try {
    vehiclePeople.value = await api.getVehiclePeople(props.vehicleId)
  } catch (err) {
    console.error('Failed to load vehicle people', err)
  }
}

async function handleDriverChange(event: Event) {
  const val = (event.target as HTMLSelectElement).value
  const driverId = val.trim() ? val.trim() : null
  if (!props.vehicleId || !selectedCostDrive.value?.id) return
  try {
    await api.updateDriveDriver(props.vehicleId, selectedCostDrive.value.id, driverId)
    const refreshed = await props.refreshDrive(selectedCostDrive.value.id)
    if (refreshed) {
      selectedCostDrive.value = refreshed
    }
  } catch (err: any) {
    void showAlert(t('common.errorWithMessage', { message: err.message }), t('shell.confirm.error'), 'danger')
  }
}
</script>

<template>
  <ModalShell v-if="selectedCostDrive" v-model:open="open" size="lg" footer-class="items-center justify-between">
    <template #title>
        <div class="flex items-center gap-2.5 min-w-0 pr-2">
          <button
            v-if="parentTrip || backLabel"
            type="button"
            @click="parentTrip ? backToTrip() : emit('back')"
            class="tap p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors shrink-0"
            :title="parentTrip ? $t('drives.driveCostModal.backToTrip') : backLabel" :aria-label="parentTrip ? $t('drives.driveCostModal.backToTrip') : backLabel"
          >
            <ArrowLeft class="w-4 h-4" />
          </button>
          <div class="p-2 rounded-xl shrink-0 bg-slate-800 text-slate-300">
            <component :is="selectedCostDrive.is_trip_group ? Layers : Coins" class="w-5 h-5" />
          </div>
          <div class="min-w-0">
            <h3 class="text-base font-bold text-white line-clamp-2">
              {{ selectedCostDrive.is_trip_group ? $t('drives.driveCostModal.tripTitle', { name: selectedCostDrive.trip_group_name }) : $t('drives.driveCostModal.driveTitle') }}
            </h3>
            <p class="text-xs text-slate-400">{{ formatDate(selectedCostDrive.start_time) }}</p>
          </div>
        </div>
    </template>
    <template v-if="canManage || canManageTrip" #actions>
      <button type="button" class="tap-text inline-flex items-center gap-1 rounded-lg px-2 text-xs font-semibold text-slate-300 transition-colors hover:bg-slate-800 hover:text-white" @click="canManageTrip ? emit('edit-trip', selectedCostDrive) : emit('edit', selectedCostDrive)">
        <Pencil class="h-3.5 w-3.5" aria-hidden="true" />{{ $t('common.edit') }}
      </button>
    </template>


      <!-- Trip Summary Route -->
      <div class="bg-slate-800/60 border border-slate-700/60 p-3.5 rounded-2xl space-y-2">
        <div class="text-sm font-semibold text-white flex items-center gap-2">
          <MapPin class="w-4 h-4 text-rose-400 shrink-0" />
          <span class="truncate">{{ selectedCostDrive.start_address || $t('drives.driveCostModal.start') }}</span>
          <span class="text-slate-400">→</span>
          <span class="truncate">{{ selectedCostDrive.end_address || $t('drives.driveCostModal.end') }}</span>
        </div>
        <div class="flex items-center gap-3 text-xs text-slate-300 flex-wrap">
          <span class="font-bold text-rose-400">{{ formatDistance(selectedCostDrive.distance_km, 1) }}</span>
          <span v-if="selectedCostDrive.duration_min" class="text-slate-400">{{ $t('drives.driveCostModal.min', { duration_min: selectedCostDrive.duration_min }) }}</span>
          <span v-if="selectedCostDrive.drives_count" class="text-sky-400 font-semibold">{{ $t('drives.driveCostModal.legs', { drives_count: selectedCostDrive.drives_count }) }}</span>
          <span v-if="selectedCostDrive.speed_avg" class="text-slate-400">{{ $t('drives.driveCostModal.kmHAvg', { speed: speedUnit(), speed_avg: Math.round(kmToDisplayDistance(selectedCostDrive.speed_avg)) }) }}</span>
          <span v-if="selectedCostDrive.costs?.fuel_liters" class="text-theme-energy">{{ $t('drives.driveCostModal.fuelLitres', { volume: formatVolume(Number(selectedCostDrive.costs.fuel_liters)) }) }}</span>
          <span v-if="selectedCostDrive.consumption_kwh_100km" class="text-slate-400">{{ $t(selectedCostDrive.energy_estimated ? 'drives.driveCard.kwh100kmEstimated' : 'drives.driveCard.kwh100km', { unit: distanceUnit(), consumption_kwh_100km: formatPerDistanceValue(selectedCostDrive.consumption_kwh_100km) }) }}</span>
          <span v-if="selectedCostDrive.costs?.electricity_kwh" class="text-theme-energy">{{ $t('drives.driveCostModal.kwh', { electricity_kwh: formatQuantity(Number(selectedCostDrive.costs.electricity_kwh)) }) }}</span>
          <a
            v-if="teslamateDriveUrl(selectedCostDrive)"
            :href="teslamateDriveUrl(selectedCostDrive)!"
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex items-center gap-1 font-medium text-info-400 underline underline-offset-2 hover:text-info-300"
            :title="$t('drives.driveCostModal.openThisDriveInThe')"
          >
            <ExternalLink class="w-3 h-3" /> {{ $t('expenses.teslamateLinks.details') }}
          </a>
        </div>

        <p v-if="selectedCostDrive.is_trip_group && selectedCostDrive.trip_group_notes" class="pt-2 border-t border-slate-700/60 text-xs text-slate-400">{{ selectedCostDrive.trip_group_notes }}</p>

        <!-- Tag qualification (only for individual drives) -->
        <div v-if="prefs.proPersoEnabled && !selectedCostDrive.is_trip_group && vehicleStore.canEdit" class="pt-2 border-t border-slate-700/60 flex items-center justify-between gap-2">
          <span class="text-xs text-slate-400">{{ $t('drives.driveCostModal.classification') }}</span>
          <div class="flex items-center gap-1.5">
            <button
              type="button"
              @click="emit('toggle-tag', selectedCostDrive, 'Pro')"
              class="px-2.5 py-1 text-xs font-semibold rounded-lg border transition-all"
              :class="
                selectedCostDrive.tags?.includes('Pro')
                  ? 'bg-rose-500/20 text-rose-300 border-rose-500/40 shadow-sm'
                  : 'bg-slate-800 text-slate-400 border-slate-700 hover:text-white'
              "
            >
              {{ $t('drives.driveCostModal.work') }}
            </button>
            <button
              type="button"
              @click="emit('toggle-tag', selectedCostDrive, 'Perso')"
              class="px-2.5 py-1 text-xs font-semibold rounded-lg border transition-all"
              :class="
                selectedCostDrive.tags?.includes('Perso')
                  ? 'bg-rose-500/20 text-rose-300 border-rose-500/40 shadow-sm'
                  : 'bg-slate-800 text-slate-400 border-slate-700 hover:text-white'
              "
            >
              {{ $t('drives.driveCostModal.personal') }}
            </button>
          </div>
        </div>

        <!-- Driver attribution (only for individual drives) -->
        <div v-if="!selectedCostDrive.is_trip_group && vehicleStore.canEdit" class="pt-2 border-t border-slate-700/60 flex items-center justify-between gap-2">
          <label for="drive-driver-select" class="text-xs text-slate-400 flex items-center gap-1.5 cursor-pointer">
            <User class="w-3.5 h-3.5 text-sky-400" />
            {{ $t('drives.driverLabel') }}
          </label>
          <select
            id="drive-driver-select"
            :value="selectedCostDrive.driver_id || ''"
            @change="handleDriverChange($event)"
            class="field focus:border-sky-500 max-sm:appearance-auto!"
          >
            <option value="">{{ defaultDriverOption }}</option>
            <option v-for="p in vehiclePeople" :key="p.id" :value="p.id">
              {{ p.name }}
            </option>
          </select>
        </div>
      </div>

      <p v-if="selectedCostDrive.is_suggestion" class="text-xs text-sky-300 bg-sky-500/10 border border-sky-500/20 rounded-xl px-3 py-2">
        {{ $t('drives.driveCostModal.suggestionNotice') }}
      </p>

      <p v-if="selectedCostDrive.costs?.has_estimates" class="text-xs text-warning-400/90 bg-warning-500/10 border border-warning-500/20 rounded-xl px-3 py-2 flex items-start gap-2">
        <AlertTriangle class="w-3.5 h-3.5 shrink-0 mt-0.5" />
        <span>{{ $t('drives.driveCostModal.someItemsUseADefault') }}</span>
      </p>

      <DriveCostLegs v-if="selectedCostDrive.is_trip_group && tripLegs.length" :trip-legs="tripLegs" @open="openLeg" />

      <DriveCostCarpools
        v-if="selectedCostDrive.is_trip_group && tripCarpools.length"
        :trip-carpools="tripCarpools"
        :vehicle-currency="vehicleCurrency"
        :title="$t('drives.driveCostModal.tripCarpools', { count: tripCarpools.length })"
        @open="openCarpool"
      />
      <DriveCostCarpools
        v-else-if="driveCarpools.length"
        :trip-carpools="driveCarpools"
        :vehicle-currency="vehicleCurrency"
        :title="$t('drives.driveCostModal.driveCarpools', { count: driveCarpools.length })"
        @open="openCarpool"
      />

      <!-- Same layout as the monthly detail: donut on the left, itemized costs on the right -->
      <div class="grid grid-cols-1 md:grid-cols-5 gap-6 items-start">
      <div class="md:col-span-2 bg-slate-800/30 border border-slate-800 rounded-xl p-4 flex flex-col items-center justify-center">
        <h4 class="text-xs font-bold text-white mb-2 self-start">{{ $t('drives.driveCostModal.breakdownTitle') }}</h4>
        <div class="w-full h-56 sm:h-64 relative">
          <CostDonut
            :items="breakdown.items"
            :empty-label="$t('drives.driveCostModal.noCost')"
            :chart-label="$t('drives.driveCostModal.breakdownAria')"
            :currency="vehicleCurrency"
          />
        </div>
      </div>

      <!-- Cost Breakdown List -->
      <div class="md:col-span-3 space-y-2.5">
        <DriveCostRows :drive="selectedCostDrive" :breakdown="breakdown" :currency="vehicleCurrency" />

        <DriveCostTolls
          v-model:drive="selectedCostDrive"
          :vehicle-id="vehicleId"
          :trip-drive-ids="tripDriveIds"
          :start-with-toll-entry="startWithTollEntry"
          :breakdown="breakdown"
          :refresh-drive="refreshDrive"
        />

        <CostTotalBar
          :total="formatAmount(selectedCostDrive.costs?.total_cost || 0, vehicleCurrency)"
          :per-distance="formatCostPerDistance(selectedCostDrive.costs?.cost_per_km, vehicleCurrency, 3, true)"
          :total-label="$t('drives.driveCostModal.totalCostPrice')"
          :per-distance-label="$t('drives.driveCostModal.costPerKilometre', { unit: distanceUnit() })"
        />
      </div>
      </div>

      <div v-if="canManage || canManageTrip || canRemoveFromTrip" class="flex flex-wrap items-center justify-center gap-x-2">
        <button
          v-if="canRemoveFromTrip"
          type="button"
          class="tap-text rounded-lg px-2 text-xs font-semibold text-slate-300 transition-colors hover:bg-slate-800 hover:text-white"
          @click="emit('remove-from-trip', selectedCostDrive)"
        >
          {{ $t('drives.driveCostModal.removeFromTrip') }}
        </button>
        <DetailDeleteButton v-if="canManage || canManageTrip" @delete="canManageTrip ? emit('delete-trip', selectedCostDrive) : emit('delete', selectedCostDrive)" />
      </div>

    <template #footer>
        <button
          @click="open = false"
          class="btn btn-lg btn-secondary"
        >
          {{ $t('common.close') }}
        </button>
        <div v-if="selectedCostDrive.is_suggestion && vehicleStore.canEdit" class="flex items-center gap-2">
          <button
            type="button"
            @click="emit('dismiss-trip', selectedCostDrive)"
            class="btn btn-lg btn-secondary"
            :title="$t('drives.tripSuggestions.dismissTitle')"
          >
            {{ $t('drives.tripSuggestions.dismiss') }}
          </button>
          <button
            type="button"
            @click="emit('create-trip', selectedCostDrive)"
            class="btn btn-lg btn-primary"
          >
            <Layers class="w-4 h-4" />
            <span>{{ $t('drives.tripSuggestions.create') }}</span>
          </button>
        </div>
        <div v-else-if="!selectedCostDrive.is_suggestion && vehicleStore.canEdit" class="flex items-center gap-2">
          <button
            @click="open = false; emit('carpool', selectedCostDrive.is_trip_group ? { tripGroupId: selectedCostDrive.id } : { driveIds: [selectedCostDrive.id] })"
            class="btn btn-lg btn-primary"
          >
            <Users class="w-4 h-4" />
            <span>{{ $t('drives.driveCostModal.shareAsACarpool') }}</span>
          </button>
        </div>
    </template>
  </ModalShell>
</template>
