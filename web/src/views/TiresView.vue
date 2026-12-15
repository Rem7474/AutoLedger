<script setup lang="ts">
import { Disc as PageIcon, Archive, ChartGantt, Copy, Disc, History, Package, Pencil, Plus, Snowflake } from '@/icons'
import TabBar, { type TabItem } from '@/components/TabBar.vue'
import PageHeader from '@/components/PageHeader.vue'
import { useTireHistory } from '@/composables/useTireHistory'
import { useTireList } from '@/composables/useTireList'
import { useRefreshHandler } from '@/composables/usePullToRefresh'
import { useTireSelection } from '@/composables/useTireSelection'
import LoadError from '@/components/LoadError.vue'
import ListSkeleton from '@/components/ListSkeleton.vue'
import type { SelectionAction } from '@/utils/selectionActions'
import { t } from '@/i18n'
import { ref, onMounted, computed, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useVehicleStore } from '@/stores/vehicle'
import { api } from '@/services/api'
import BulkSelectionBar from '@/components/BulkSelectionBar.vue'
import SelectAllToggle from '@/components/SelectAllToggle.vue'
import TireQuickRotationBar from '@/components/tires/TireQuickRotationBar.vue'
import TireSetSummary from '@/components/tires/TireSetSummary.vue'
import TireOdometerTimeline from '@/components/tires/TireOdometerTimeline.vue'
import TireSetOverview from '@/components/tires/TireSetOverview.vue'
import { useIsMobile } from '@/composables/useIsMobile'
import TireAxleCard from '@/components/tires/TireAxleCard.vue'
import TireStorageCard from '@/components/tires/TireStorageCard.vue'
import TireDisposedCard from '@/components/tires/TireDisposedCard.vue'
import TireAddModal from '@/components/tires/TireAddModal.vue'
import TireHistoryModal from '@/components/tires/TireHistoryModal.vue'
import TireSessionModal from '@/components/tires/TireSessionModal.vue'
import TireLogModal from '@/components/tires/TireLogModal.vue'
import TirePackSwapModal from '@/components/tires/TirePackSwapModal.vue'
import TireEditModal from '@/components/tires/TireEditModal.vue'
import TireDisposeModal from '@/components/tires/TireDisposeModal.vue'
import TireBatchSessionModal from '@/components/tires/TireBatchSessionModal.vue'
import TireDuplicateSessionModal from '@/components/tires/TireDuplicateSessionModal.vue'
import TireBatchDisposeModal from '@/components/tires/TireBatchDisposeModal.vue'
import TireCopyHistoryModal from '@/components/tires/TireCopyHistoryModal.vue'
import SheetRow from '@/components/SheetRow.vue'
import EmptyState from '@/components/EmptyState.vue'
import { describeFittedSet, getLastDismountInfo } from '@/utils/tires'

// The page owns the tire list, the selection and which modal is open; each modal owns its form and
// its API call and reports back with "saved".
const vehicleStore = useVehicleStore()
const {
  tires,
  loading,
  loadError,
  loadFailed,
  ready,
  vehicleId,
  mountedTires,
  hasMountedTires,
  storageTires,
  disposedTires,
  loadTires,
} = useTireList()
const currentOdometer = computed(() => vehicleStore.activeVehicle?.current_odometer || 0)

// Active tab: 'chassis' (Montés), 'storage' (Au garage), or 'disposed' (Rebut), synced with ?tab=
const route = useRoute()
const router = useRouter()
type TireTab = 'chassis' | 'storage' | 'disposed'
function parseTireTab(raw: unknown): TireTab {
  const v = String(Array.isArray(raw) ? raw[0] : (raw ?? '')).toLowerCase()
  return v === 'storage' || v === 'disposed' ? v : 'chassis'
}
const activeTab = ref<TireTab>(parseTireTab(route.query.tab))
function switchTireTab(next: TireTab) {
  activeTab.value = next
  const query: Record<string, any> = { ...route.query }
  if (next === 'chassis') delete query.tab
  else query.tab = next
  void router.replace({ query })
}
watch(() => route.query.tab, (q) => {
  const parsed = parseTireTab(q)
  if (activeTab.value !== parsed) activeTab.value = parsed
})
const tabs = computed<TabItem[]>(() => [
  { key: 'chassis', label: t('tires.tiresView.tiresFittedOnTheVehicle'), icon: Disc },
  { key: 'storage', label: t('tires.tiresView.catalogueAndGarageStock'), icon: Package },
  { key: 'disposed', label: t('tires.tiresView.scrapped'), icon: Archive, muted: disposedTires.value.length === 0 },
])

const isMobile = useIsMobile()
const wheels = [
  { pos: 'FL', labelKey: 'tires.wheels.FL' },
  { pos: 'FR', labelKey: 'tires.wheels.FR' },
  { pos: 'RL', labelKey: 'tires.wheels.RL' },
  { pos: 'RR', labelKey: 'tires.wheels.RR' },
]
// The same four wheels, grouped by axle for the wide layout (the phone overview lists them as tiles)
const axles = [
  { titleKey: 'tires.timeline.front', wheels: wheels.slice(0, 2) },
  { titleKey: 'tires.timeline.rear', wheels: wheels.slice(2) },
]
const fittedSet = computed(() => describeFittedSet(mountedTires.value))

// Modals
const showAddTireModal = ref(false)
const showBatchSessionModal = ref(false)
const showCopyHistoryModal = ref(false)
const showBatchDisposeModal = ref(false)
const showPackSwapModal = ref(false)
const showTireEditModal = ref(false)
const showDisposeModal = ref(false)

const tireEditIds = ref<string[]>([])
const copyHistorySource = ref<any | null>(null)

const {
  selectedTireIds,
  toggleTireSelection,
  currentTabTireIds,
  isCurrentTabAllSelected,
  isCurrentTabPartlySelected,
  toggleSelectAllCurrentTab,
  canBatchDispose,
} = useTireSelection({ tires, mountedTires, storageTires, disposedTires, activeTab })

const {
  showHistoryModal,
  showSessionModal,
  showDuplicateSessionModal,
  showLogModal,
  selectedTire,
  selectedTireStats,
  tireSessions,
  tireLogs,
  editingSessionId,
  editingSessionVersion,
  sessionInitialForm,
  copiedSession,
  sessionToDuplicate,
  editingLogId,
  editingLogVersion,
  logInitialForm,
  openHistoryModal,
  openTimelineTire,
  refreshAfterHistoryChange,
  reloadHistoryAndList,
  onTireDisposed,
  handleDeleteTire,
  openAddSessionModal,
  openEditSessionModal,
  handleDeleteSession,
  copySession,
  pasteSessionToCurrentTire,
  openDuplicateSessionModal,
  openLogModal,
  editLog,
  handleDeleteLog,
} = useTireHistory({ tires, loadTires, selectedTireIds })

watch(
  () => [vehicleStore.activeVehicle?.id, activeTab.value],
  () => {
    selectedTireIds.value = []
  }
)

watch(
  () => [vehicleStore.activeVehicle?.id, vehicleStore.lastSyncTimestamp],
  () => {
    void loadTires()
  }
)

// The odometer the vehicle was acquired at: the timeline starts there rather than at 0 km. Best effort, the
// timeline falls back to 0 when the vehicle has no ownership record.
const startOdometer = ref<number | null>(null)
async function loadStartOdometer() {
  const id = vehicleStore.activeVehicle?.id
  startOdometer.value = null
  if (!id) return
  try {
    const ownership = await api.getOwnership(id)
    if (vehicleStore.activeVehicle?.id === id) startOdometer.value = Number(ownership?.start_odometer) || null
  } catch {
    // no ownership record: the axis starts at 0
  }
}
watch(() => vehicleStore.activeVehicle?.id, loadStartOdometer)

onMounted(() => {
  void loadTires()
  void loadStartOdometer()
})
useRefreshHandler(() => loadTires(true))

function openPackSwapModal() {
  if (!vehicleStore.activeVehicle) return
  if (storageTires.value.length === 0) return
  showPackSwapModal.value = true
}

function mountOnEmptyWheel() {
  if (storageTires.value.length > 0) activeTab.value = 'storage'
  else openAddModal()
}

function openAddModal() {
  showAddTireModal.value = true
}

// Edit one or several tires
const selectionActions = computed<SelectionAction[]>(() => [
  { key: 'edit', label: t('tires.tiresView.editInBulk'), icon: Pencil, run: () => openTireEdit(selectedTireIds.value) },
  {
    key: 'scrap',
    label: t('tires.tiresView.scrap'),
    icon: Archive,
    run: () => openBatchDisposeModal(),
    disabled: !canBatchDispose.value,
    reason: t('tires.tiresView.scrapNone'),
  },
])

function openTireEdit(ids: string[]) {
  tireEditIds.value = [...ids]
  showTireEditModal.value = true
}

async function onTireEdited() {
  selectedTireIds.value = []
  await refreshAfterHistoryChange()
}

function openBatchSessionModal() {
  if (storageTires.value.length === 0) return
  showBatchSessionModal.value = true
}

function openBatchDisposeModal() {
  if (!selectedTireIds.value.length) return
  showBatchDisposeModal.value = true
}

async function onBatchDisposed() {
  selectedTireIds.value = []
  await loadTires(true)
}

function openCopyHistoryModal() {
  let source: any | null
  if (selectedTireIds.value.length === 1) {
    const s = tires.value.find((t) => t.tire.id === selectedTireIds.value[0])
    source = s?.tire || tires.value[0]?.tire || null
  } else {
    source = storageTires.value[0]?.tire || tires.value[0]?.tire || null
  }
  if (!source) return
  copyHistorySource.value = source
  showCopyHistoryModal.value = true
}

async function onHistoryCopied() {
  await refreshAfterHistoryChange()
}

async function onSessionSaved() {
  await reloadHistoryAndList()
}

async function onLogSaved() {
  await refreshAfterHistoryChange()
}

// The reading being edited is deleted from the footer of its panel, with Undo.
function onDeleteEditedLog() {
  const log = tireLogs.value.find((l) => l.id === editingLogId.value)
  showLogModal.value = false
  if (log) handleDeleteLog(log)
}
</script>

<template>
  <div class="space-y-6">
    <!-- Header & Actions -->
    <PageHeader :title="$t('shell.nav.tires')" :icon="PageIcon">
      <template #actions>
      <!-- Action Buttons -->
      <div v-if="vehicleStore.canEdit" class="flex items-center gap-2 flex-wrap">
        <button
          @click="openPackSwapModal()"
          :disabled="storageTires.length === 0"
          :aria-describedby="storageTires.length === 0 ? 'change-set-reason' : undefined"
          class="btn btn-lg btn-secondary"
          :title="storageTires.length === 0 ? $t('tires.tiresView.changeSetNoStorage') : $t('tires.tiresView.swapTheFittedSetWith')"
        >
          <Snowflake class="w-4 h-4 text-slate-300" />
          <span>{{ $t('tires.tiresView.changeSet') }}</span>
        </button>

        <button
          @click="openAddModal()"
          class="btn btn-lg btn-primary"
        >
          <Plus class="w-4 h-4" />
          {{ $t('tires.tiresView.addTires') }}
        </button>
      </div>
    
      </template>
    </PageHeader>
    <p v-if="vehicleStore.canEdit && ready && storageTires.length === 0" id="change-set-reason" class="sr-only">{{ $t('tires.tiresView.changeSetNoStorage') }}</p>

    <!-- Viewer mode banner -->
    <div
      v-if="!vehicleStore.canEdit"
      class="p-3.5 card flex items-center gap-3 text-xs text-slate-400"
    >
      <Disc class="w-4 h-4 text-slate-400 shrink-0" />
      <span>{{ $t('tires.tiresView.youAreViewingThisVehicle') }} <strong>{{ $t('tires.tiresView.readOnly') }}</strong>{{ $t('tires.tiresView.modeChangesToTiresRotations') }}</span>
    </div>

    <TabBar :model-value="activeTab" :tabs="tabs" :label="$t('shell.nav.tires')" id-prefix="tires-tab" @update:model-value="switchTireTab($event as TireTab)" />

    <!-- Sticky Bulk Selection Bar -->
    <BulkSelectionBar
      v-if="vehicleStore.canEdit"
      :count="selectedTireIds.length"
      noun="tire"
      :actions="selectionActions"
      @clear="selectedTireIds = []"
    />

    <!-- Header row: Select all toggle & Total info -->
    <div v-if="vehicleStore.canEdit && activeTab === 'disposed' && currentTabTireIds.length > 0" class="flex items-center text-xs text-slate-400 px-2">
      <SelectAllToggle
        :checked="isCurrentTabAllSelected"
        :indeterminate="isCurrentTabPartlySelected"
        :label="isCurrentTabAllSelected ? $t('tires.tiresView.deselectAll') : $t('tires.tiresView.selectAll')"
        @toggle="toggleSelectAllCurrentTab"
      />
    </div>

    <LoadError v-if="loadFailed" :message="loadError" @retry="loadTires" />
    <ListSkeleton v-else-if="!ready && vehicleId" :rows="3" />

    <!-- TAB 1: CHASSIS INTERACTIF (PNEUS MONTÉS) -->
    <div v-if="ready && activeTab === 'chassis'" class="space-y-6">
      <!-- Below sm the set is one card and a tile per wheel instead of three figures and four near-identical cards -->
      <TireSetOverview
        v-if="isMobile && tires.length > 0"
        :mounted="mountedTires"
        :wheels="wheels"
        :selected-ids="selectedTireIds"
        :can-mount="vehicleStore.canEdit"
        @open="openHistoryModal"
        @toggle="toggleTireSelection"
        @mount="mountOnEmptyWheel"
      />
      <TireSetSummary v-else-if="hasMountedTires" :mounted="mountedTires" />
      <SheetRow v-slot="{ bare, close }" :title="$t('tires.tiresView.timelineRow')" :hint="$t('tires.tiresView.timelineHint')" :icon="ChartGantt" :enabled="tires.length > 0">
        <TireOdometerTimeline
          :tires="tires"
          :current-odometer="vehicleStore.activeVehicle?.current_odometer || 0"
          :start-odometer="startOdometer"
          :bare="bare"
          @select-tire="close(); openTimelineTire($event)"
        />
      </SheetRow>
      <!-- On a phone the wheels are tiles: a long press starts the selection there -->
      <div v-if="vehicleStore.canEdit" class="flex flex-wrap items-center justify-between gap-3">
        <SelectAllToggle
          v-if="currentTabTireIds.length > 0"
          class="max-sm:hidden"
          :checked="isCurrentTabAllSelected"
          :indeterminate="isCurrentTabPartlySelected"
          :label="isCurrentTabAllSelected ? $t('tires.tiresView.deselectAll') : $t('tires.tiresView.selectAll')"
          @toggle="toggleSelectAllCurrentTab"
        />
        <TireQuickRotationBar :has-mounted-tires="hasMountedTires" :tires="tires" @layout="tires = $event" @rotated="loadTires" />
      </div>

      <EmptyState v-if="tires.length === 0" :icon="Disc" :title="$t('tires.tiresView.noTireYet')">
        {{ $t('tires.tiresView.noTireYetHint') }}
        <template v-if="vehicleStore.canEdit" #actions>
          <button type="button" @click="openAddModal()" class="btn btn-primary">
            {{ $t('tires.tiresView.addTires') }}
          </button>
        </template>
      </EmptyState>

      <!-- One card per axle, two wheels each -->
      <div v-else-if="!isMobile" class="space-y-4">
        <TireAxleCard
          v-for="axle in axles"
          :key="axle.titleKey"
          :title="$t(axle.titleKey)"
          :wheels="axle.wheels.map((w) => ({ pos: w.pos, label: $t(w.labelKey) }))"
          :mounted="mountedTires"
          :selected-ids="selectedTireIds"
          :show-model="!fittedSet.uniform"
          :can-mount="vehicleStore.canEdit"
          @open="openHistoryModal"
          @toggle="toggleTireSelection"
          @mount="mountOnEmptyWheel"
        />
      </div>
    </div>

    <!-- TAB 2: CATALOGUE & STOCK AU GARAGE -->
    <div v-if="ready && activeTab === 'storage'" class="space-y-4">
      <div v-if="storageTires.length === 0" class="bg-slate-900/60 border border-slate-800 rounded-3xl p-12 text-center text-slate-400 space-y-3">
        <Package class="w-10 h-10 mx-auto text-slate-400" />
        <h3 class="text-base font-bold text-white">{{ $t('tires.tiresView.noTireInGarageStorage') }}</h3>
        <p class="text-xs text-slate-400 max-w-sm mx-auto">
          {{ $t('tires.tiresView.youCanRecordYourWinter') }}
        </p>
      </div>

      <div v-else class="space-y-4">
        <!-- Garage batch actions bar -->
        <div class="flex items-center justify-between flex-wrap gap-2 bg-slate-900/60 border border-slate-800 p-3 rounded-2xl">
          <div class="flex items-center gap-3 px-1 text-xs text-slate-400">
            <SelectAllToggle
              v-if="vehicleStore.canEdit"
              :checked="isCurrentTabAllSelected"
              :indeterminate="isCurrentTabPartlySelected"
              :label="isCurrentTabAllSelected ? $t('tires.tiresView.deselectAll') : $t('tires.tiresView.selectAll')"
              @toggle="toggleSelectAllCurrentTab"
            />
            <span class="font-semibold text-slate-300">{{ $t('tires.tiresView.tireSInGarageStorage', { length: storageTires.length }) }}</span>
          </div>
          <div class="flex items-center gap-2 flex-wrap">
            <button
              v-if="vehicleStore.canEdit"
              @click="openCopyHistoryModal()"
              class="btn btn-secondary"
              :title="$t('tires.tiresView.copyATireSWhole')"
            >
              <Copy class="w-3.5 h-3.5 text-sky-400" />
              <span>{{ $t('tires.tiresView.copyATireSHistory') }}</span>
            </button>
            <button
              v-if="vehicleStore.canEdit"
              @click="openBatchSessionModal()"
              class="btn btn-secondary"
              :title="$t('tires.tiresView.recordAPastSessionOn')"
            >
              <History class="w-3.5 h-3.5 text-rose-400" />
              <span>{{ $t('tires.tiresView.addAPastSessionOn') }}</span>
            </button>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <TireStorageCard
            v-for="t in storageTires"
            :key="t.tire.id"
            :t="t"
            :selected="selectedTireIds.includes(t.tire.id)"
            :selecting="selectedTireIds.length > 0"
            @open="openHistoryModal"
            @toggle="toggleTireSelection"
          />
      </div>
      </div>
    </div>

    <!-- TAB 3: PNEUS MIS AU REBUT -->
    <div v-if="ready && activeTab === 'disposed' && disposedTires.length === 0" class="bg-slate-900/60 border border-slate-800 rounded-3xl p-12 text-center text-slate-400 space-y-3">
      <Archive class="w-10 h-10 mx-auto text-slate-400" />
      <h3 class="text-base font-bold text-white">{{ $t('tires.tiresView.noScrappedTire') }}</h3>
      <p class="text-xs text-slate-400 max-w-sm mx-auto">{{ $t('tires.tiresView.noScrappedTireHint') }}</p>
    </div>

    <div v-if="ready && activeTab === 'disposed' && disposedTires.length > 0" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
      <TireDisposedCard
        v-for="t in disposedTires"
        :key="t.tire.id"
        :t="t"
        :selected="selectedTireIds.includes(t.tire.id)"
        :selecting="selectedTireIds.length > 0"
        :dismount="getLastDismountInfo(tires, t.tire.id)"
        @open="openHistoryModal"
        @toggle="toggleTireSelection"
      />
    </div>

    <TireAddModal
      v-model:open="showAddTireModal"
      :vehicle-id="vehicleId"
      :current-odometer="currentOdometer"
      @saved="loadTires"
    />

    <TireHistoryModal
      v-model:open="showHistoryModal"
      :selected-tire="selectedTire"
      :selected-tire-stats="selectedTireStats"
      :tire-sessions="tireSessions"
      :tire-logs="tireLogs"
      :copied-session="copiedSession"
      @edit-tire="openTireEdit([selectedTire.id])"
      @dispose-tire="showDisposeModal = true"
      @delete-tire="handleDeleteTire(selectedTire)"
      @paste-session="pasteSessionToCurrentTire"
      @add-session="openAddSessionModal"
      @copy-session="copySession"
      @duplicate-session="openDuplicateSessionModal"
      @edit-session="openEditSessionModal"
      @delete-session="handleDeleteSession"
      @add-log="openLogModal(selectedTireStats)"
      @edit-log="editLog"
    />

    <TireSessionModal
      v-model:open="showSessionModal"
      :vehicle-id="vehicleId"
      :selected-tire="selectedTire"
      :copied-session="copiedSession"
      :editing-session-id="editingSessionId"
      :editing-session-version="editingSessionVersion"
      :initial-form="sessionInitialForm"
      @saved="onSessionSaved"
    />

    <TireLogModal
      v-model:open="showLogModal"
      :vehicle-id="vehicleId"
      :selected-tire="selectedTire"
      :editing-log-id="editingLogId"
      :editing-log-version="editingLogVersion"
      :initial-form="logInitialForm"
      @saved="onLogSaved"
      @delete="onDeleteEditedLog"
    />

    <TirePackSwapModal
      v-model:open="showPackSwapModal"
      :vehicle-id="vehicleId"
      :storage-tires="storageTires"
      :current-odometer="currentOdometer"
      @saved="loadTires"
    />

    <TireEditModal
      v-model:open="showTireEditModal"
      :vehicle-id="vehicleId"
      :tires="tires"
      :tire-ids="tireEditIds"
      :fallback-tire="selectedTire"
      :fallback-stats="selectedTireStats"
      @saved="onTireEdited"
    />

    <TireDisposeModal
      v-model:open="showDisposeModal"
      :vehicle-id="vehicleId"
      :selected-tire="selectedTire"
      :tires="tires"
      :current-odometer="currentOdometer"
      @saved="onTireDisposed"
    />

    <TireBatchSessionModal
      v-model:open="showBatchSessionModal"
      :vehicle-id="vehicleId"
      :storage-tires="storageTires"
      :selected-tire-ids="selectedTireIds"
      :current-odometer="currentOdometer"
      @saved="loadTires"
    />

    <TireDuplicateSessionModal
      v-model:open="showDuplicateSessionModal"
      :vehicle-id="vehicleId"
      :selected-tire="selectedTire"
      :session-to-duplicate="sessionToDuplicate"
      :tires="tires"
      @saved="loadTires"
    />

    <TireBatchDisposeModal
      v-model:open="showBatchDisposeModal"
      :vehicle-id="vehicleId"
      :selected-tire-ids="selectedTireIds"
      :tires="tires"
      :current-odometer="currentOdometer"
      @saved="onBatchDisposed"
    />

    <TireCopyHistoryModal
      v-model:open="showCopyHistoryModal"
      :vehicle-id="vehicleId"
      :tires="tires"
      :source="copyHistorySource"
      @saved="onHistoryCopied"
    />
  </div>
</template>
