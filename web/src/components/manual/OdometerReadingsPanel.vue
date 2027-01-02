<script setup lang="ts">
import { intlLocale, t } from '@/i18n'
import { computed, ref, watch, onMounted } from 'vue'
import { useRefreshHandler } from '@/composables/usePullToRefresh'
import { Fuel, Gauge, Lock, Plus } from '@/icons'
import ModalShell from '@/components/ModalShell.vue'
import OdometerReadingForm from '@/components/manual/OdometerReadingForm.vue'
import { useIsMobile } from '@/composables/useIsMobile'
import EmptyState from '@/components/EmptyState.vue'
import ListSkeleton from '@/components/ListSkeleton.vue'
import LoadError from '@/components/LoadError.vue'
import { useVehicleResource } from '@/composables/useVehicleResource'
import CardOpenButton from '@/components/CardOpenButton.vue'
import BulkSelectionBar from '@/components/BulkSelectionBar.vue'
import RowSelectBox from '@/components/RowSelectBox.vue'
import RowLeading from '@/components/RowLeading.vue'
import SelectionHint from '@/components/SelectionHint.vue'
import { useRowSelection } from '@/composables/useRowSelection'
import { editDeleteActions, type SelectionAction } from '@/utils/selectionActions'
import KpiCard from '@/components/KpiCard.vue'
import FigureSecondary from '@/components/FigureSecondary.vue'
import { useConfirm } from '@/composables/useConfirm'
import { useVehicleStore } from '@/stores/vehicle'
import { api, type Vehicle } from '@/services/api'
import { useStaleWrite } from '@/composables/useStaleWrite'
import { distanceUnit, formatDistance, formatDistanceValue } from '@/units'
import { useSubmit } from '@/composables/useSubmit'
import { deleteRowsWithUndo, deleteWithUndo } from '@/composables/useUndoableDelete'
import SwipeToDelete from '@/components/SwipeToDelete.vue'
import { capabilitiesOf } from '@/utils/capabilities'
import { dayKey, todayIso } from '@/utils/dates'
import { mergeOdometerHistory } from '@/utils/odometerHistory'
import { groupByMonth, monthDistances, monthSectionLabel, pageSlice } from '@/utils/monthGroups'
import MonthSection from '@/components/MonthSection.vue'
import InfiniteSentinel from '@/components/InfiniteSentinel.vue'

const props = defineProps<{
  vehicle: Vehicle
  canEdit: boolean
}>()

const vehicleStore = useVehicleStore()
const { showAlert } = useConfirm()

// `data` stays null until a load succeeds: a failed or pending load is never read as "no reading"
type History = { readings: any[]; fuelLogs: any[]; fuelError: string | null }
const { data, loading, error, load } = useVehicleResource<History | null>(() => null, async (vehicleId): Promise<History> => {
  let fuelError: string | null = null
  const [list, fuel] = await Promise.all([
    api.getOdometerCheckpoints(vehicleId),
    // The readings are shown without the fill-ups when only those fail, and the failure is said
    capabilitiesOf(props.vehicle).refuels
      ? api.getFuelLogs(vehicleId).catch((err: any) => {
          fuelError = err?.message ?? ''
          return null
        })
      : Promise.resolve(null),
  ])
  const keptFuelLogs: any[] = fuelError === null ? [] : (data.value?.fuelLogs ?? [])
  return { readings: list, fuelLogs: fuel?.logs ?? keptFuelLogs, fuelError }
})
const loadError = computed(() => error.value ?? data.value?.fuelError ?? null)
const readings = computed<any[]>({
  get: () => data.value?.readings ?? [],
  set: (list) => {
    if (data.value) data.value = { ...data.value, readings: list }
  },
})
const fuelLogs = computed(() => data.value?.fuelLogs ?? [])
// The readings plus the fill-ups that carry a mileage: both feed the monthly smoothing and the estimates
const history = computed(() => mergeOdometerHistory(readings.value, fuelLogs.value))
// The latest mileage of the history, and what the vehicle has driven since: the figures the page opens on
const lastReading = computed(() => history.value.reduce<(typeof history.value)[number] | null>((best, r) => (!best || r.date >= best.date ? r : best), null))
const sinceLastReading = computed(() => {
  const current = Number(props.vehicle?.current_odometer)
  return lastReading.value && Number.isFinite(current) && current >= lastReading.value.odometer ? current - lastReading.value.odometer : null
})
// The list shows the newest readings first, a page at a time, under a header per month with the distance the month added
const PAGE_SIZE = 15
const pages = ref(1)
const newestFirst = computed(() => [...history.value].reverse())
const page = computed(() => pageSlice(newestFirst.value, PAGE_SIZE, pages.value))
const distances = computed(() => monthDistances(history.value))
const sections = computed(() => {
  const today = dayKey()
  return groupByMonth(page.value.visible, (r) => r.date).map((s) => {
    const km = distances.value.get(s.month)
    return { ...s, label: monthSectionLabel(s.month, today, intlLocale()), subtotal: km === undefined ? null : `+${formatDistance(km)}` }
  })
})
const { explainStaleWrite } = useStaleWrite()
const editingId = ref<string | null>(null)
const editingVersion = ref<number | undefined>(undefined)
const isMobile = useIsMobile()
// On a phone the form is a sheet: it opens for a new reading or an edit, and closes once saved or dismissed
const formOpen = ref(false)
const form = ref({
  date: todayIso(),
  odometer: '',
  notes: '',
})

// Reloads behind the rows on screen (pull to refresh, after a write); with nothing shown yet, through the skeleton
const reload = () => load(data.value !== null)

function resetForm() {
  editingId.value = null
  editingVersion.value = undefined
  form.value = {
    date: todayIso(),
    odometer: props.vehicle?.current_odometer ? String(Math.round(props.vehicle.current_odometer)) : '',
    notes: '',
  }
}

function openAddForm() {
  resetForm()
  formOpen.value = true
}

function startEdit(r: any) {
  formOpen.value = true
  editingId.value = r.id
  editingVersion.value = r.version
  form.value = {
    date: new Date(r.date).toISOString().substring(0, 10),
    odometer: String(Math.round(r.odometer)),
    notes: r.notes || '',
  }
}

const { pending: submitting, run: runOnce } = useSubmit()

async function saveAction() {
  const odo = Number(form.value.odometer)
  if (form.value.odometer === '' || Number.isNaN(odo) || odo < 0) {
    void showAlert(t('manual.odometerReadingsPanel.validOdometer'), t('common.requiredField'), 'warning')
    return
  }
  try {
    const payload = {
      date: form.value.date,
      odometer: odo,
      notes: form.value.notes.trim() || undefined,
    }
    if (editingId.value) {
      await api.updateOdometerCheckpoint(props.vehicle.id, editingId.value, { ...payload, expected_version: editingVersion.value })
    } else {
      await api.createOdometerCheckpoint(props.vehicle.id, payload)
    }
    formOpen.value = false
    resetForm()
    await reload()
    // A reading raises the odometer of a combustion vehicle and reshapes the monthly smoothing
    await vehicleStore.fetchVehicles()
    vehicleStore.lastSyncTimestamp = Date.now()
  } catch (err: any) {
    if (await explainStaleWrite(err)) {
      formOpen.value = false
      resetForm()
      await reload()
      return
    }
    void showAlert(t('common.errorWithMessage', { message: err.message }), t('shell.confirm.error'), 'danger')
  }
}
const save = () => runOnce(saveAction)

// A single reading goes at once and comes back with Undo, the server is asked when that time is over
function remove(r: any) {
  const index = readings.value.findIndex((x) => x.id === r.id)
  deleteWithUndo({
    message: t('manual.odometerReadingsPanel.readingDeleted'),
    hide: () => {
      readings.value = readings.value.filter((x) => x.id !== r.id)
    },
    restore: () => {
      if (readings.value.some((x) => x.id === r.id)) return
      const next = [...readings.value]
      next.splice(Math.min(Math.max(index, 0), next.length), 0, r)
      readings.value = next
    },
    commit: () => api.deleteOdometerCheckpoint(props.vehicle.id, r.id),
    committed: () => {
      void reload()
      vehicleStore.lastSyncTimestamp = Date.now()
    },
    onError: (err: any) => void showAlert(t('common.errorWithMessage', { message: err.message }), t('shell.confirm.error'), 'danger'),
  })
}

// A selection goes at once under one Undo, the server is asked when that time is over
function removeMany(items: any[]) {
  if (items.length === 1) return remove(items[0])
  deleteRowsWithUndo({
    list: readings,
    items,
    key: (r) => r.id,
    message: t('manual.odometerReadingsPanel.readingsDeleted', { count: items.length }),
    remove: (r) => api.deleteOdometerCheckpoint(props.vehicle.id, r.id),
    committed: () => {
      void reload()
      vehicleStore.lastSyncTimestamp = Date.now()
    },
    onError: (err: any) => void showAlert(t('common.errorWithMessage', { message: err.message }), t('shell.confirm.error'), 'danger'),
  })
}

// Only the manual readings can be edited or deleted: fill-ups and Home Assistant readings are listed for context
const isManualReading = (r: any) => r.kind !== 'FUEL' && r.source !== 'HA'
const manualReadings = computed(() => history.value.filter(isManualReading))
const { selected, selectedIds, clear, isSelected, toggle, showBox, press, onPointerdown, onRowClick } = useRowSelection(
  manualReadings,
  computed(() => props.canEdit),
  (r) => startEdit(r),
)
const actions = computed<SelectionAction[]>(() => editDeleteActions(selected.value, { edit: (r) => startEdit(r), remove: removeMany }))

// The detail's own Delete (the form in edit mode): the form closes and the reading goes with the same Undo
function removeEditing() {
  const r = readings.value.find((x) => x.id === editingId.value)
  formOpen.value = false
  resetForm()
  if (r) remove(r)
}

// Dismissing the sheet drops an edit in progress, so the next "Add" starts from a clean form
watch(formOpen, (open) => {
  if (!open) resetForm()
})
watch(() => props.vehicle?.id, () => {
  pages.value = 1
  resetForm()
  void load()
})
onMounted(() => {
  resetForm()
  void load()
})
useRefreshHandler(reload)
</script>

<template>
  <div class="space-y-5">
    <p class="text-xs text-slate-400 max-sm:hidden">
      {{ $t('manual.odometerReadingsPanel.odometerReadingsSpreadTheUntracked') }}
    </p>

    <div v-if="!loading" class="space-y-3">
      <KpiCard
        lead
        :label="$t('manual.odometerReadingsPanel.currentReading')"
        :value="vehicle?.current_odometer ? formatDistanceValue(vehicle.current_odometer) : null"
        :unit="` ${distanceUnit()}`"
      />
      <div class="grid grid-cols-2 gap-4 px-1 sm:gap-6">
        <FigureSecondary
          :label="$t('manual.odometerReadingsPanel.lastReading')"
          :value="lastReading ? formatDistanceValue(lastReading.odometer) : null"
          :unit="` ${distanceUnit()}`"
        >
          <p v-if="lastReading" class="mt-0.5 text-xs text-slate-400">{{ new Date(lastReading.date).toLocaleDateString(intlLocale(), { day: 'numeric', month: 'short', year: 'numeric' }) }}</p>
        </FigureSecondary>
        <FigureSecondary
          :label="$t('manual.odometerReadingsPanel.sinceLastReading')"
          :value="sinceLastReading === null ? null : formatDistanceValue(sinceLastReading)"
          :unit="` ${distanceUnit()}`"
        />
      </div>
    </div>

    <!-- A phone adds and edits in a sheet, opened by the Add button of the history -->
    <OdometerReadingForm
      v-if="canEdit && !isMobile"
      v-model:date="form.date"
      v-model:odometer="form.odometer"
      v-model:notes="form.notes"
      :editing="!!editingId"
      :submitting="submitting"
      :can-edit="canEdit"
      @submit="save"
      @cancel="resetForm"
      @delete="removeEditing"
    />
    <Teleport v-if="canEdit && isMobile" to="body">
      <ModalShell v-model:open="formOpen" :title="editingId ? $t('manual.odometerReadingsPanel.edit') : $t('manual.odometerReadingsPanel.new')" size="sm">
        <p class="mb-4 text-xs text-slate-400">{{ $t('manual.odometerReadingsPanel.odometerReadingsSpreadTheUntracked') }}</p>
        <OdometerReadingForm
          v-model:date="form.date"
          v-model:odometer="form.odometer"
          v-model:notes="form.notes"
          in-sheet
          :editing="!!editingId"
          :submitting="submitting"
          :can-edit="canEdit"
          @submit="save"
          @cancel="formOpen = false"
          @delete="removeEditing"
        />
      </ModalShell>
    </Teleport>

    <div class="space-y-3">
      <div class="flex items-center justify-between">
        <h4 class="text-xs font-bold text-white">{{ $t('manual.odometerReadingsPanel.historyOfRecordedReadings') }}</h4>
        <div v-if="isMobile">
          <slot name="tools" />
        </div>
        <span v-else-if="data && !loading && (history.length > 0 || loadError === null)" class="text-xs text-slate-400">{{ $t('manual.odometerReadingsPanel.pointS', { length: history.length }) }}</span>
      </div>

      <LoadError v-if="!loading && loadError !== null" :message="loadError" @retry="load()" />

      <ListSkeleton v-if="loading || (!data && loadError === null)" :label="$t('manual.odometerReadingsPanel.loadingTheReadings')" />

      <EmptyState v-else-if="history.length === 0 && loadError === null" :icon="Gauge" :title="$t('manual.odometerReadingsPanel.noManualReadingYet')">
        {{ $t('manual.odometerReadingsPanel.noReadingHint') }}
        <!-- A wide screen has the form on the page already -->
        <template v-if="canEdit && isMobile" #actions>
          <button type="button" class="btn btn-secondary" @click="openAddForm">
            <Plus class="w-4 h-4" aria-hidden="true" />
            {{ $t('manual.odometerReadingsPanel.addReading') }}
          </button>
        </template>
      </EmptyState>

      <div v-else-if="history.length > 0" class="space-y-2">
        <BulkSelectionBar v-if="canEdit" :count="selectedIds.length" :actions="actions" @clear="clear" />
        <SelectionHint v-if="canEdit && manualReadings.length > 0" />
        <MonthSection v-for="section in sections" :key="section.month" :label="section.label" :subtotal="section.subtotal">
          <SwipeToDelete v-for="r in section.items" :key="r.key" :disabled="!canEdit || !isManualReading(r) || selectedIds.length > 0" @delete="remove(r)">
          <div
            class="relative hover:border-slate-700/90 card p-3 sm:p-4 flex items-center justify-between gap-3 transition-colors max-sm:select-none max-sm:[-webkit-touch-callout:none]"
            :class="{ '!border-rose-500/40 bg-slate-800/40': isSelected(r) }"
          >
            <CardOpenButton
              v-if="canEdit && isManualReading(r)"
              :label="$t('manual.odometerReadingsPanel.editReading', { unit: distanceUnit(), km: formatDistanceValue(r.odometer) })"
              @click="onRowClick(r)"
              @pointerdown="onPointerdown($event, r)"
              @pointermove="press.onPointermove"
              @pointerup="press.onPointerup"
              @pointercancel="press.onPointercancel"
              @contextmenu="press.onContextmenu"
            />
            <RowLeading :icon="r.kind === 'FUEL' ? Fuel : Gauge" :selected="isSelected(r)" />
            <RowSelectBox v-if="showBox && isManualReading(r)" :id="r.key" :checked="isSelected(r)" :label="$t('shell.bulkSelectionBar.selectRow')" @toggle="toggle(r)" />
            <!-- A reading that cannot be selected (a fill-up, one sent by Home Assistant) shows a lock in the column of the checkbox -->
            <span
              v-else-if="showBox"
              class="grid w-8 shrink-0 place-items-center text-slate-400 max-sm:hidden"
              :title="r.kind === 'FUEL' ? $t('manual.odometerReadingsPanel.fromFillUpHint') : r.source === 'HA' ? $t('manual.odometerReadingsPanel.fromHomeAssistantHint') : undefined"
              aria-hidden="true"
            >
              <Lock class="size-3.5" />
            </span>
            <div class="min-w-0 flex-1">
              <div class="text-sm font-semibold text-white flex flex-wrap items-center gap-2">
                <span class="tabular-nums">{{ formatDistance(r.odometer) }}</span>
              </div>
              <div class="text-xs text-slate-400 mt-0.5">
                {{ new Date(r.date).toLocaleDateString(intlLocale(), { day: 'numeric', month: 'short' }) }}<template v-if="r.kind === 'FUEL'"> · {{ $t('manual.odometerReadingsPanel.fromFillUp') }}</template><template v-else-if="r.source === 'HA'"> · {{ $t('manual.odometerReadingsPanel.fromHomeAssistant') }}</template>
              </div>
              <p v-if="r.notes" class="text-xs text-slate-400 truncate mt-0.5">{{ r.notes }}</p>
            </div>

            <router-link v-if="r.kind === 'FUEL'" to="/energy?tab=HISTORY" class="relative z-10 tap p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors shrink-0" :aria-label="$t('manual.odometerReadingsPanel.seeFillUps')" :title="$t('manual.odometerReadingsPanel.seeFillUps')">
              <Fuel class="w-4 h-4" />
            </router-link>
          </div>
          </SwipeToDelete>
        </MonthSection>
        <InfiniteSentinel v-if="page.more" :loading="false" :label="$t('manual.odometerReadingsPanel.showOlder')" @more="pages++" />
      </div>
    </div>
  </div>
</template>
