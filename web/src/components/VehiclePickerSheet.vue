<script setup lang="ts">
import { watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Car, Check, Garage, Plus, Users } from '@/icons'
import ModalShell from '@/components/ModalShell.vue'
import { releaseBackEntry } from '@/composables/useEscapeToClose'
import { useVehicleStore } from '@/stores/vehicle'
import { formatDistance } from '@/units'
import { ALL_VEHICLES, type VehicleScope } from '@/utils/vehicleScope'

// Picker for the active vehicle, the household overview (when several vehicles exist), and garage actions.
// Opens as a bottom sheet on a phone and a compact dialog on desktop, avoiding native <select> clipping.
const props = defineProps<{ scope: VehicleScope }>()
const open = defineModel<boolean>('open', { required: true })

const router = useRouter()
const route = useRoute()
const vehicleStore = useVehicleStore()

// The sheet closes when the route changes, releasing the held Back entry first so query-only changes (`/?scope=all`) are not undone by history.back().
watch(() => route.fullPath, () => {
  if (!open.value) return
  releaseBackEntry()
  open.value = false
})

function selectAll() {
  if (props.scope === 'all') {
    open.value = false
    return
  }
  void router.push({ path: '/', query: { scope: ALL_VEHICLES } })
}

function selectVehicle(id: string) {
  vehicleStore.setActiveVehicle(id)
  if (props.scope === 'all') {
    void router.replace({ path: '/' })
  } else if (route.query.v) {
    void router.replace({ query: { ...route.query, v: id } })
  } else {
    open.value = false
  }
}

function manageVehicles() {
  void router.push('/vehicles')
}

function addVehicle() {
  void router.push({ path: '/vehicles', query: { add: '1' } })
}
</script>

<template>
  <ModalShell v-model:open="open" :title="$t('shell.topBar.activeVehicle')" :icon="Car" size="sm" data-testid="vehicle-picker-sheet">
    <ul class="space-y-1">
      <li v-if="vehicleStore.vehicles.length > 1">
        <button
          type="button"
          class="flex min-h-12 w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-sm font-semibold transition-colors"
          :class="scope === 'all' ? 'bg-rose-500/10 text-rose-400' : 'text-slate-200 hover:bg-slate-800'"
          :aria-current="scope === 'all' ? 'true' : undefined"
          @click="selectAll"
        >
          <span class="flex min-w-0 items-center gap-3">
            <Users class="h-5 w-5 shrink-0" aria-hidden="true" />
            <span class="truncate">{{ $t('fleet.today.allVehicles') }}</span>
          </span>
          <Check v-if="scope === 'all'" class="h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
        </button>
      </li>

      <li v-for="v in vehicleStore.vehicles" :key="v.id">
        <button
          type="button"
          class="flex min-h-12 w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left transition-colors"
          :class="scope !== 'all' && vehicleStore.activeVehicle?.id === v.id ? 'bg-rose-500/10 text-rose-400' : 'text-slate-200 hover:bg-slate-800'"
          :aria-current="scope !== 'all' && vehicleStore.activeVehicle?.id === v.id ? 'true' : undefined"
          @click="selectVehicle(v.id)"
        >
          <span class="flex min-w-0 items-center gap-3">
            <Car class="h-5 w-5 shrink-0" aria-hidden="true" />
            <span class="min-w-0">
              <span class="block truncate text-sm font-semibold">{{ v.name }}</span>
              <span class="block text-xs text-slate-400 tabular-nums">{{ formatDistance(v.current_odometer || 0) }}</span>
            </span>
          </span>
          <Check v-if="scope !== 'all' && vehicleStore.activeVehicle?.id === v.id" class="h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
        </button>
      </li>
    </ul>

    <ul class="mt-2 space-y-1 border-t border-slate-800 pt-2">
      <li v-if="vehicleStore.vehicles.length > 1">
        <button
          type="button"
          class="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-sm font-medium text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
          @click="manageVehicles"
        >
          <Garage class="h-5 w-5 shrink-0" aria-hidden="true" />
          {{ $t('vehicles.vehicleView.manage') }}
        </button>
      </li>
      <li>
        <button
          type="button"
          class="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-sm font-medium text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
          @click="addVehicle"
        >
          <Plus class="h-5 w-5 shrink-0" aria-hidden="true" />
          {{ $t('shell.topBar.addAVehicle') }}
        </button>
      </li>
    </ul>
  </ModalShell>
</template>
