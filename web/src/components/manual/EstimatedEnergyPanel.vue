<script setup lang="ts">
import NumberInput from '@/components/NumberInput.vue'
import StatusLabel from '@/components/StatusLabel.vue'
import { intlLocale, t } from '@/i18n'
import DistanceInput from '@/components/DistanceInput.vue'
import { ref, computed, watch, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { Zap } from '@/icons'
import { useConfirm } from '@/composables/useConfirm'
import { useVehicleStore } from '@/stores/vehicle'
import { api, type Vehicle } from '@/services/api'
import { currencySymbol, formatAmount } from '@/currency'
import { distanceUnit, formatDistance, formatPerDistanceValue, perDistance } from '@/units'
import { hasEnergyEstimate } from '@/utils/vehicles'

const props = defineProps<{
  vehicle: Vehicle
  canEdit: boolean
}>()

const router = useRouter()
const vehicleStore = useVehicleStore()
const { showAlert } = useConfirm()

const form = ref<{ kwh_100km: number | null; price_per_kwh: number | null }>({ kwh_100km: null, price_per_kwh: null })
const saving = ref(false)
const tco = ref<any | null>(null)

const preview = computed(() => {
  const kwh100 = Number(form.value.kwh_100km)
  if (!kwh100 || kwh100 <= 0 || form.value.price_per_kwh == null) return null
  const rate = Number(form.value.price_per_kwh)
  if (!(rate >= 0)) return null
  const distance = tco.value?.estimated_energy_distance_km ?? (tco.value?.completeness?.untracked_distance_km || 0)
  if (distance <= 0) return null
  const kwh = (distance * kwh100) / 100
  return { distance, kwh, cost: kwh * rate }
})

function syncForm() {
  form.value = {
    kwh_100km: props.vehicle?.estimated_kwh_100km ?? null,
    price_per_kwh: props.vehicle?.estimated_price_per_kwh ?? null,
  }
}

async function loadTco() {
  tco.value = await api.getTCO(props.vehicle.id).catch(() => null)
}

async function save() {
  const kwh100 = form.value.kwh_100km != null ? Number(form.value.kwh_100km) : null
  const rate = form.value.price_per_kwh != null ? Number(form.value.price_per_kwh) : null
  if (kwh100 !== null && (kwh100 < 1 || kwh100 > 100)) {
    const min = perDistance(1).toLocaleString(intlLocale(), { maximumFractionDigits: 1 })
    const max = perDistance(100).toLocaleString(intlLocale(), { maximumFractionDigits: 1 })
    void showAlert(t('manual.estimatedEnergyPanel.invalidConsumption', { unit: distanceUnit(), min, max }), t('manual.estimatedEnergyPanel.invalidField'), 'warning')
    return
  }
  if (rate !== null && (!Number.isFinite(rate) || rate < 0)) {
    void showAlert(t('manual.estimatedEnergyPanel.invalidRate', { cur: currencySymbol(vehicleStore.currency) }), t('manual.estimatedEnergyPanel.invalidField'), 'warning')
    return
  }
  saving.value = true
  try {
    await api.updateEstimatedEnergy(props.vehicle.id, {
      estimated_kwh_100km: kwh100,
      estimated_price_per_kwh: rate,
    })
    await vehicleStore.fetchVehicles()
    await loadTco()
    vehicleStore.lastSyncTimestamp = Date.now()
    void showAlert(t('manual.estimatedEnergyPanel.saved'), t('common.success'), 'success')
  } catch (err: any) {
    void showAlert(t('common.errorWithMessage', { message: err.message }), t('shell.confirm.error'), 'danger')
  } finally {
    saving.value = false
  }
}

async function clear() {
  form.value = { kwh_100km: null, price_per_kwh: null }
  await save()
}

watch(() => props.vehicle?.id, () => {
  syncForm()
  void loadTco()
})
onMounted(() => {
  syncForm()
  void loadTco()
})
</script>

<template>
  <div class="space-y-5">
    <div class="card p-4 space-y-4">
      <div class="flex items-center justify-between gap-3">
        <div class="flex items-center gap-2.5 min-w-0">
          <div class="p-2 bg-theme-energy/10 text-theme-energy rounded-lg shrink-0">
            <Zap class="w-4 h-4" />
          </div>
          <div class="min-w-0">
            <h4 class="text-xs font-bold text-white">{{ $t('manual.estimatedEnergyPanel.energyEstimate') }}</h4>
            <p class="text-xs text-slate-400">{{ $t('manual.estimatedEnergyPanel.automaticallyFillInTheEnergy') }}</p>
          </div>
        </div>
        <StatusLabel
          v-if="hasEnergyEstimate(vehicle)"
          tone="info"
          :label="$t('manual.estimatedEnergyPanel.active')"
        />
        <StatusLabel v-else tone="neutral" :label="$t('manual.estimatedEnergyPanel.notConfigured')" />
      </div>

      <form class="space-y-3" @submit.prevent="save">
        <div class="flex flex-wrap items-end gap-3">
          <div class="w-full sm:w-56">
            <label for="pre-tm-kwh" class="block text-xs font-semibold text-slate-300 mb-1">{{ $t('manual.estimatedEnergyPanel.averageConsumptionKwh100km', { unit: distanceUnit() }) }}</label>
            <DistanceInput kind="per-distance"
              id="pre-tm-kwh"
              v-model="form.kwh_100km"
              step="0.1"
              min="1"
              max="100"
              :placeholder="$t('common.example', { value: formatPerDistanceValue(16.5, 1) })"
              :disabled="!canEdit"
              class="field"
            />
          </div>
          <div class="w-full sm:w-56">
            <label for="pre-tm-rate" class="block text-xs font-semibold text-slate-300 mb-1">{{ $t('manual.estimatedEnergyPanel.electricityRateKwh', { cur: currencySymbol(vehicleStore.currency) }) }}</label>
            <NumberInput
              id="pre-tm-rate"
              v-model="form.price_per_kwh"
              min="0.01"
              :placeholder="$t('common.example', { value: $n(0.22) })"
              :disabled="!canEdit"
              class="field"
            />
          </div>
        </div>

        <div v-if="preview" class="bg-slate-900/80 border border-slate-800 rounded-xl p-3 text-xs space-y-1">
          <div class="text-slate-300 font-semibold flex items-center justify-between">
            <span>{{ $t('manual.estimatedEnergyPanel.estimateOverSmoothedKm', { distance: formatDistance(preview.distance) }) }}</span>
            <span class="text-theme-energy font-bold">
              ≈ {{ formatAmount(preview.cost, vehicleStore.currency) }}
            </span>
          </div>
          <p class="text-slate-400 text-xs">
            {{ $t('manual.estimatedEnergyPanel.estimatedVolume') }}
            <strong class="text-slate-200">{{ $t('manual.estimatedEnergyPanel.kwh', { kwh: Math.round(preview.kwh).toLocaleString(intlLocale()) }) }}</strong>
            {{ $t('manual.estimatedEnergyPanel.kmSpreadProRataAcross', { unit: distanceUnit(), cost: formatAmount(perDistance(preview.cost / (preview.distance || 1)), vehicleStore.currency, 3) }) }}
          </p>
        </div>

        <div v-if="canEdit" class="flex items-center justify-between pt-1">
          <button
            v-if="vehicle?.estimated_kwh_100km || vehicle?.estimated_price_per_kwh != null"
            type="button"
            class="tap-text text-xs text-slate-400 hover:text-rose-400 transition-colors"
            @click="clear"
          >
            {{ $t('manual.estimatedEnergyPanel.resetDisable') }}
          </button>
          <span v-else></span>

          <button
            type="submit"
            :disabled="saving"
            class="btn btn-lg btn-primary"
          >
            <Zap class="w-3.5 h-3.5" />
            <span>{{ saving ? $t('common.loading') : $t('manual.estimatedEnergyPanel.saveEstimate') }}</span>
          </button>
        </div>
      </form>
    </div>

    <div class="card p-4 flex items-center justify-between gap-3 text-xs text-slate-300">
      <span>{{ $t('manual.estimatedEnergyPanel.aChargeMadeOutsideTeslamate') }}</span>
      <button
        type="button"
        class="shrink-0 px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-semibold rounded-xl"
        @click="router.push('/energy?tab=HISTORY')"
      >
        {{ $t('manual.estimatedEnergyPanel.chargesOutsideTeslamate') }}
      </button>
    </div>
  </div>
</template>
