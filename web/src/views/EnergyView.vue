<script setup lang="ts">
import ActionMenu from '@/components/ActionMenu.vue'
import PageAddButton from '@/components/PageAddButton.vue'
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Eye, Fuel, Gauge, MapPin, SlidersHorizontal, UploadCloud, Zap } from '@/icons'
import PageHeader from '@/components/PageHeader.vue'
import TabBar, { type TabItem } from '@/components/TabBar.vue'
import SegmentedControl from '@/components/SegmentedControl.vue'
import CostsPeriodBar from '@/components/period/CostsPeriodBar.vue'
import LoadError from '@/components/LoadError.vue'
import EnergyEfficiencyPanel from '@/components/dashboard/EnergyEfficiencyPanel.vue'
import ChargingInsights from '@/components/expenses/ChargingInsights.vue'
import HybridShareCard from '@/components/vehicle/HybridShareCard.vue'
import ChargesPanel from '@/components/expenses/ChargesPanel.vue'
import FuelLogsPanel from '@/components/manual/FuelLogsPanel.vue'
import EstimatedEnergyPanel from '@/components/manual/EstimatedEnergyPanel.vue'
import TariffPlansPanel from '@/components/tariffs/TariffPlansPanel.vue'
import ChargingPlacesModal from '@/components/expenses/ChargingPlacesModal.vue'
import ChargeModal from '@/components/expenses/ChargeModal.vue'
import QualifyChargesModal from '@/components/expenses/QualifyChargesModal.vue'
import DocumentPreviewModal from '@/components/expenses/DocumentPreviewModal.vue'
import CSVImportModal from '@/components/CSVImportModal.vue'
import { api, type ExpenseDocumentHeader, type TariffPlan } from '@/services/api'
import { useVehicleStore } from '@/stores/vehicle'
import { useConfirm } from '@/composables/useConfirm'
import { useDocumentPreview } from '@/composables/useDocumentPreview'
import { useExpenseDeletions } from '@/composables/useExpenseDeletions'
import { useVehicleCharges } from '@/composables/useVehicleCharges'
import { useVehicleResource } from '@/composables/useVehicleResource'
import { useRefreshHandler } from '@/composables/usePullToRefresh'
import { tariffSettingsPayload } from '@/utils/vehicles'
import { t } from '@/i18n'

type EnergyTab = 'OVERVIEW' | 'HISTORY' | 'SETTINGS'

const route = useRoute()
const router = useRouter()
const vehicleStore = useVehicleStore()
const { showAlert } = useConfirm()

const vehicle = computed(() => vehicleStore.activeVehicle)
const vehicleId = computed(() => vehicle.value?.id ?? '')
const currentOdometer = computed(() => vehicle.value?.current_odometer || 0)
const hasCharges = computed(() => vehicleStore.capabilities.charges)
const hasRefuels = computed(() => vehicleStore.capabilities.refuels)
const isHybrid = computed(() => hasCharges.value && hasRefuels.value)
const onlyRefuels = computed(() => !hasCharges.value && hasRefuels.value)

const availableTabs = computed<EnergyTab[]>(() => {
  if (onlyRefuels.value) return ['HISTORY']
  return ['OVERVIEW', 'HISTORY', 'SETTINGS']
})

function parseTab(raw: unknown): EnergyTab {
  const upper = String(Array.isArray(raw) ? raw[0] : (raw ?? '')).toUpperCase()
  if (upper === 'CHARGES' || upper === 'FUEL') return 'HISTORY'
  if (upper === 'TARIFFS' || upper === 'ESTIMATE') return 'SETTINGS'
  if (upper === 'EFFICIENCY') return 'OVERVIEW'
  return availableTabs.value.includes(upper as EnergyTab) ? (upper as EnergyTab) : availableTabs.value[0]
}

const activeTab = ref<EnergyTab>(parseTab(route.query.tab))
const historySubTab = ref<'CHARGES' | 'FUEL'>(onlyRefuels.value ? 'FUEL' : 'CHARGES')
const missingCostOnly = ref(route.query.missing === '1' || route.query.missing === 'true')

const tabs = computed<TabItem[]>(() => {
  if (onlyRefuels.value) return []
  return [
    { key: 'OVERVIEW', label: t('expenses.expensesView.efficiency'), icon: Gauge },
    {
      key: 'HISTORY',
      label: isHybrid.value ? t('expenses.expensesView.chargesAndFuel') : t('expenses.expensesView.charges'),
      icon: Zap,
    },
    { key: 'SETTINGS', label: t('expenses.expensesView.tariffsAndPlaces'), icon: SlidersHorizontal },
  ]
})

const hybridHistoryOptions = computed(() => [
  { value: 'CHARGES', label: t('expenses.expensesView.charges'), icon: Zap },
  { value: 'FUEL', label: t('expenses.expensesView.fillUps'), icon: Fuel },
])

function switchTab(next: EnergyTab) {
  activeTab.value = next
  const query: Record<string, any> = { ...route.query }
  if (next === availableTabs.value[0]) delete query.tab
  else query.tab = next
  if (next !== 'HISTORY') delete query.missing
  void router.replace({ query })
}

watch(
  () => [route.query.tab, route.query.missing, onlyRefuels.value] as const,
  ([qTab, qMissing, refuelsOnly]) => {
    const parsed = parseTab(qTab)
    if (activeTab.value !== parsed) activeTab.value = parsed
    if (refuelsOnly) historySubTab.value = 'FUEL'
    missingCostOnly.value = qMissing === '1' || qMissing === 'true'
  },
)

// Charges state
const {
  items: charges,
  total: chargesTotal,
  withoutCost: chargesWithoutCost,
  loading: loadingCharges,
  loadingMore: loadingMoreCharges,
  error: loadError,
  moreError,
  load: loadChargePages,
  loadMore,
} = useVehicleCharges(missingCostOnly)
const pendingChargesCount = ref(0)

// Documents for attaching receipts to charges
const { data: documents, load: loadDocuments } = useVehicleResource<ExpenseDocumentHeader[]>(() => [], async (id) => (await api.getDocuments(id)) ?? [])
const { previewDoc, closeDocPreview, viewOrDownloadDocument } = useDocumentPreview(() => vehicleStore.activeVehicle?.id)

// Modals
const showChargeModal = ref(false)
const editingCharge = ref<any | null>(null)
const showPlacesModal = ref(false)
const showQualifyModal = ref(false)
const showCSVImportModal = ref(false)
const fuelReloadKey = ref(0)

// Vehicle tariff plan assignment (directly editable on the Settings tab)
const tariffPlans = ref<TariffPlan[]>([])
const savingTariffSetting = ref(false)
async function loadTariffPlans() {
  if (!hasCharges.value) return
  try {
    tariffPlans.value = (await api.getTariffPlans()).plans ?? []
  } catch {
    // Non-blocking: TariffPlansPanel handles its own error state
  }
}
async function saveVehicleTariff(patch: { tariff_plan_id?: string | null; is_home_charger_default?: boolean }) {
  if (!vehicle.value || !vehicleStore.isOwner || savingTariffSetting.value) return
  savingTariffSetting.value = true
  try {
    await api.updateVehicle(vehicle.value.id, tariffSettingsPayload(vehicle.value, patch))
  } catch (err: any) {
    void showAlert(t('common.errorWithMessage', { message: err?.message ?? '' }), t('shell.confirm.error'), 'danger')
  } finally {
    // Also after a refusal, which may come from a change made elsewhere
    await vehicleStore.fetchVehicles()
    savingTariffSetting.value = false
  }
}

function onDocumentAdded(doc: ExpenseDocumentHeader) {
  documents.value.unshift(doc)
}

async function checkPendingCharges() {
  try {
    const res = await api.getPendingCharges()
    pendingChargesCount.value = res.pending_charges?.length || 0
  } catch {
    pendingChargesCount.value = 0
  }
}

async function loadCharges(silent = false) {
  if (!hasCharges.value) return
  void checkPendingCharges()
  await loadChargePages(silent)
}

async function loadMoreCharges() {
  await loadMore()
  if (moreError.value !== null) void showAlert(t('common.errorWithMessage', { message: moreError.value }), t('shell.confirm.error'), 'danger')
}

function toggleMissingCost() {
  missingCostOnly.value = !missingCostOnly.value
  const query: Record<string, any> = { ...route.query, tab: 'HISTORY' }
  if (missingCostOnly.value) query.missing = '1'
  else delete query.missing
  void router.replace({ query })
}

async function reviewChargeCost(c: any, reviewed: boolean) {
  try {
    await api.setChargeCostReview(vehicleId.value, c.id, reviewed)
    await refreshData()
  } catch (err: any) {
    void showAlert(t('common.errorWithMessage', { message: err.message }), t('shell.confirm.error'), 'danger')
  }
}

function openAddChargeModal() {
  editingCharge.value = null
  showChargeModal.value = true
  void loadDocuments(true)
}

async function openEditChargeModal(c: any) {
  if (!vehicle.value) return
  try {
    const [record] = await Promise.all([api.getCharge(vehicle.value.id, c.id), loadDocuments(true)])
    editingCharge.value = record
    showChargeModal.value = true
  } catch (err: any) {
    void showAlert(t('common.errorWithMessage', { message: err?.message ?? '' }), t('shell.confirm.error'), 'danger')
  }
}

function onImported() {
  fuelReloadKey.value++
  void refreshData()
}

const refreshData = () => loadCharges(true)
useRefreshHandler(refreshData)

const { handleDeleteCharges, handleDeleteCharge } = useExpenseDeletions(documents, refreshData, { charges })

watch(
  () => [vehicle.value?.id, activeTab.value, missingCostOnly.value, vehicleStore.lastSyncTimestamp],
  () => {
    if (activeTab.value === 'HISTORY' && hasCharges.value) void loadCharges()
    if (activeTab.value === 'SETTINGS' && hasCharges.value) void loadTariffPlans()
  },
)

onMounted(() => {
  if (activeTab.value === 'HISTORY' && hasCharges.value) void loadCharges()
  if (activeTab.value === 'SETTINGS' && hasCharges.value) void loadTariffPlans()
})

const showChargeActions = computed(() => activeTab.value === 'HISTORY' && hasCharges.value && (!isHybrid.value || historySubTab.value === 'CHARGES'))
const showFuelImport = computed(() => activeTab.value === 'HISTORY' && hasRefuels.value && (onlyRefuels.value || historySubTab.value === 'FUEL'))
</script>

<template>
  <div v-if="vehicle" class="space-y-6">
    <PageHeader :title="onlyRefuels ? $t('expenses.expensesView.fillUps') : $t('shell.nav.energy')" :icon="onlyRefuels ? Fuel : Zap">
      {{ $t('expenses.expensesView.consumptionSubtitle') }}
      <template v-if="vehicleStore.canEdit" #actions>
        <div class="flex items-center gap-2">
          <PageAddButton v-if="showChargeActions" :label="$t('expenses.expensesView.addCharge')" @click="openAddChargeModal" />
          <ActionMenu v-if="showChargeActions || showFuelImport" phone :label="$t('common.moreActions')" :heading="$t('shell.nav.energy')">
            <button type="button" class="menu-item" @click="showCSVImportModal = true">
              <UploadCloud class="h-4 w-4" aria-hidden="true" />
              {{ $t('expenses.expensesView.importCsv') }}
            </button>
          </ActionMenu>
        </div>
      </template>
    </PageHeader>

    <div v-if="!vehicleStore.canEdit" class="p-3.5 card flex items-center gap-3 text-xs text-slate-400">
      <Eye class="w-4 h-4 text-slate-400 shrink-0" />
      <span>{{ $t('expenses.expensesView.youAreViewingThisVehicle') }} <strong>{{ $t('expenses.expensesView.readOnly') }}</strong>{{ $t('expenses.expensesView.modeAdditionsAndChangesAre') }}</span>
    </div>

    <TabBar v-if="tabs.length > 1" :model-value="activeTab" :tabs="tabs" :label="$t('shell.nav.energy')" id-prefix="energy-tab" @update:model-value="switchTab($event as EnergyTab)" />

    <!-- TAB 1: OVERVIEW (Efficiency + Charging Insights + Hybrid Share, driven by one PeriodBar) -->
    <div v-if="activeTab === 'OVERVIEW' && hasCharges" class="space-y-6">
      <CostsPeriodBar />

      <EnergyEfficiencyPanel
        :vehicle-id="vehicle.id"
        :grafana-url="vehicle.teslamate_grafana_url"
        :sync-key="vehicleStore.lastSyncTimestamp"
        show-empty
        hide-place-link
      />

      <ChargingInsights
        :vehicle-id="vehicle.id"
        :currency="vehicleStore.currency"
        :has-charges="true"
        :with-period="false"
        :sync-key="vehicleStore.lastSyncTimestamp"
        @manage-places="showPlacesModal = true"
      />

      <HybridShareCard
        v-if="isHybrid"
        :vehicle-id="vehicle.id"
        :can-edit="vehicleStore.canEdit"
      />
    </div>

    <!-- TAB 2: HISTORY (All charges with "To complete" filter, and/or fuel fill-ups) -->
    <div v-if="activeTab === 'HISTORY'" class="space-y-4">
      <SegmentedControl
        v-if="isHybrid"
        v-model="historySubTab"
        :options="hybridHistoryOptions"
        :label="$t('expenses.expensesView.chargesAndFuel')"
      />

      <template v-if="hasCharges && (!isHybrid || historySubTab === 'CHARGES')">
        <div
          v-if="pendingChargesCount > 0"
          class="p-4 bg-warning-500/10 border border-warning-500/30 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
        >
          <div class="flex items-center gap-2.5 text-warning-300">
            <Zap class="w-4 h-4 text-warning-400 shrink-0" />
            <span>
              <strong>{{ pendingChargesCount }} {{ $t('pendingCharges.bannerCount', { count: pendingChargesCount }) }}</strong>
              — {{ $t('pendingCharges.bannerDescription') }}
            </span>
          </div>
          <button
            type="button"
            class="inline-flex items-center gap-1.5 px-3 py-1.5 bg-warning-600 hover:bg-warning-500 text-white font-semibold rounded-xl transition-colors shrink-0"
            @click="showQualifyModal = true"
          >
            {{ $t('pendingCharges.qualifyButton') }}
          </button>
        </div>

        <LoadError v-if="loadError !== null" :message="loadError" @retry="loadCharges()" />

        <ChargesPanel
          v-if="loadError === null || charges.length > 0"
          :charges="charges"
          :charges-total="chargesTotal"
          :charges-without-cost="chargesWithoutCost"
          :loading="loadingCharges"
          :loading-more-charges="loadingMoreCharges"
          :missing-cost-only="missingCostOnly"
          @toggle-missing-cost="toggleMissingCost"
          @import-csv="showCSVImportModal = true"
          @load-more="loadMoreCharges"
          @edit="openEditChargeModal"
          @delete="handleDeleteCharge"
          @delete-many="handleDeleteCharges"
          @review-cost="reviewChargeCost"
          @view-document="viewOrDownloadDocument"
        />
      </template>

      <FuelLogsPanel
        v-if="hasRefuels && (onlyRefuels || historySubTab === 'FUEL')"
        :key="fuelReloadKey"
        :vehicle-id="vehicle.id"
        :can-edit="vehicleStore.canEdit"
      />
    </div>

    <!-- TAB 3: SETTINGS (Vehicle tariff assignment, Charging places, Tariff plans, Pre-tracking energy estimate) -->
    <div v-if="activeTab === 'SETTINGS' && hasCharges" class="space-y-6">
      <div v-if="vehicleStore.isOwner" class="card p-4 space-y-3">
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:items-end">
          <div>
            <label for="energy-vehicle-tariff" class="block text-xs font-semibold text-slate-300 mb-1">{{ $t('tariffs.planSelectLabel') }}</label>
            <select
              id="energy-vehicle-tariff"
              :value="vehicle.tariff_plan_id ?? ''"
              :disabled="savingTariffSetting"
              class="field"
              @change="saveVehicleTariff({ tariff_plan_id: ($event.target as HTMLSelectElement).value || null })"
            >
              <option value="">{{ $t('tariffs.noPlanManual') }}</option>
              <option v-for="p in tariffPlans" :key="p.id" :value="p.id">
                {{ p.name }} ({{ p.plan_type }})
              </option>
            </select>
          </div>
          <label for="energy-home-charger-default" class="flex min-h-11 items-center gap-2.5 rounded-xl bg-slate-800 px-3 py-2 cursor-pointer">
            <input
              id="energy-home-charger-default"
              type="checkbox"
              :checked="!!vehicle.is_home_charger_default"
              :disabled="savingTariffSetting"
              class="select-box"
              @change="saveVehicleTariff({ is_home_charger_default: ($event.target as HTMLInputElement).checked })"
            />
            <span class="text-xs font-semibold text-white">{{ $t('vehicles.homeChargerDefaultLabel') }}</span>
          </label>
        </div>
      </div>

      <div class="card flex flex-wrap items-center justify-between gap-3 p-4">
        <div class="flex min-w-0 items-center gap-3">
          <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-800 text-slate-300">
            <MapPin class="h-5 w-5" aria-hidden="true" />
          </span>
          <div class="min-w-0">
            <p class="text-sm font-semibold text-white">{{ $t('expenses.expensesView.chargingPlacesTitle') }}</p>
            <p class="text-xs text-slate-400">{{ $t('expenses.expensesView.chargingPlacesHint') }}</p>
          </div>
        </div>
        <button type="button" class="btn btn-secondary" @click="showPlacesModal = true">
          {{ $t('expenses.expensesView.manageChargingPlaces') }}
        </button>
      </div>

      <div class="card p-4">
        <TariffPlansPanel />
      </div>

      <EstimatedEnergyPanel
        v-if="!hasRefuels"
        :vehicle="vehicle"
        :can-edit="vehicleStore.canEdit"
      />
    </div>

    <ChargingPlacesModal v-model:open="showPlacesModal" :vehicle-id="vehicleId" :can-edit="vehicleStore.canEdit" @changed="refreshData" />

    <ChargeModal
      v-model:open="showChargeModal"
      :vehicle-id="vehicleId"
      :editing="editingCharge"
      :documents="documents"
      :current-odometer="currentOdometer"
      @saved="refreshData"
      @delete="handleDeleteCharge"
      @document-added="onDocumentAdded"
      @view-document="viewOrDownloadDocument"
    />

    <QualifyChargesModal v-model:open="showQualifyModal" @assigned="refreshData" />
    <DocumentPreviewModal :preview-doc="previewDoc" @close="closeDocPreview" />
    <CSVImportModal
      v-model:open="showCSVImportModal"
      :vehicle-id="vehicleId"
      :default-type="showFuelImport ? 'FUEL' : 'CHARGES'"
      @imported="onImported"
    />
  </div>
</template>
