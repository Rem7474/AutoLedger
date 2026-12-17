<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PageHeader from '@/components/PageHeader.vue'
import SegmentedControl from '@/components/SegmentedControl.vue'
import FleetOverview from '@/components/fleet/FleetOverview.vue'
import VehicleToday from '@/components/dashboard/VehicleToday.vue'
import { Car, LayoutDashboard as PageIcon, Users } from '@/icons'
import { useVehicleStore } from '@/stores/vehicle'
import { distanceUnit } from '@/units'
import { ALL_VEHICLES, scopeFromQuery } from '@/utils/vehicleScope'
import { t } from '@/i18n'

// The home page covers the active vehicle, or every vehicle of the account side by side (`?scope=all`).
// The scope is in the URL: it is shared by a link and survives a reload.
const route = useRoute()
const router = useRouter()
const vehicleStore = useVehicleStore()
const scope = computed(() => scopeFromQuery(route.query.scope, vehicleStore.vehicles.length))
const scopeOptions = computed(() => [
  { value: 'vehicle', label: vehicleStore.activeVehicle?.name || t('shell.nav.vehicle'), icon: Car },
  { value: 'all', label: t('fleet.today.allVehicles'), icon: Users },
])
function setScope(next: string) {
  if (next === 'all') void router.replace({ path: '/', query: { scope: ALL_VEHICLES } })
  else void router.replace({ path: '/' })
}
</script>

<template>
  <div class="space-y-6 max-md:pb-16">
    <PageHeader v-if="scope === 'all'" :title="$t('fleet.today.allVehicles')" :icon="Users">{{ $t('fleet.today.subtitle') }}</PageHeader>
    <PageHeader v-else class="lg:hidden" :title="$t('shell.nav.dashboard')" :icon="PageIcon">
      {{ $t('dashboard.dashboardView.subtitle', { unit: distanceUnit(), name: vehicleStore.activeVehicle?.name || $t('dashboard.dashboardView.yourVehicle') }) }}
    </PageHeader>

    <div v-if="vehicleStore.vehicles.length > 1" class="flex lg:justify-end">
      <SegmentedControl :model-value="scope" :options="scopeOptions" :label="$t('shell.topBar.activeVehicle')" @update:model-value="setScope" />
    </div>

    <FleetOverview v-if="scope === 'all'" />
    <VehicleToday v-else />
  </div>
</template>
