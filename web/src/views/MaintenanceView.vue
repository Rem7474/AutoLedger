<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Bell, Download, Eye, Paperclip, Plus, Wrench } from '@/icons'
import PageHeader from '@/components/PageHeader.vue'
import TabBar, { type TabItem } from '@/components/TabBar.vue'
import LoadError from '@/components/LoadError.vue'
import ListSkeleton from '@/components/ListSkeleton.vue'
import ListSummary from '@/components/ListSummary.vue'
import EmptyState from '@/components/EmptyState.vue'
import SwipeToDelete from '@/components/SwipeToDelete.vue'
import RemindersPanel from '@/components/expenses/RemindersPanel.vue'
import ReminderModal from '@/components/expenses/ReminderModal.vue'
import CompleteReminderModal from '@/components/expenses/CompleteReminderModal.vue'
import WebhookModal from '@/components/expenses/WebhookModal.vue'
import MaintenanceModal from '@/components/expenses/MaintenanceModal.vue'
import DocumentPreviewModal from '@/components/expenses/DocumentPreviewModal.vue'
import { api, type ExpenseDocumentHeader, type MaintenanceReminder } from '@/services/api'
import { useVehicleStore } from '@/stores/vehicle'
import { useConfirm } from '@/composables/useConfirm'
import { useReminders } from '@/composables/useReminders'
import { useVehicleResource } from '@/composables/useVehicleResource'
import { useDocumentPreview } from '@/composables/useDocumentPreview'
import { useRefreshHandler } from '@/composables/usePullToRefresh'
import { deleteWithUndo } from '@/composables/useUndoableDelete'
import { saveBlob } from '@/utils/download'
import { amountInBase } from '@/utils/expenses'
import { formatAmount } from '@/currency'
import { formatDistance } from '@/units'
import { intlLocale, t } from '@/i18n'

type MaintenanceTab = 'REMINDERS' | 'HISTORY'

const route = useRoute()
const router = useRouter()
const vehicleStore = useVehicleStore()
const { showAlert } = useConfirm()

const vehicle = computed(() => vehicleStore.activeVehicle)
const vehicleId = computed(() => vehicle.value?.id ?? '')
const currentOdometer = computed(() => vehicle.value?.current_odometer || 0)

function parseTab(raw: unknown): MaintenanceTab {
  return String(Array.isArray(raw) ? raw[0] : (raw ?? '')).toUpperCase() === 'HISTORY' ? 'HISTORY' : 'REMINDERS'
}

const activeTab = ref<MaintenanceTab>(parseTab(route.query.tab))

const tabs = computed<TabItem[]>(() => [
  { key: 'REMINDERS', label: t('expenses.expensesView.reminders'), icon: Bell },
  { key: 'HISTORY', label: t('expenses.expensesView.maintenance'), icon: Wrench },
])

function switchTab(next: MaintenanceTab) {
  activeTab.value = next
  const query: Record<string, any> = { ...route.query }
  if (next === 'REMINDERS') delete query.tab
  else query.tab = next
  void router.replace({ query })
}

watch(
  () => route.query.tab,
  (qTab) => {
    const parsed = parseTab(qTab)
    if (activeTab.value !== parsed) activeTab.value = parsed
  },
)

// Reminders & webhook
const {
  reminders,
  loadingReminders,
  remindersError,
  showReminderModal,
  editingReminder,
  reminderPreset,
  showCompleteReminderModal,
  completingReminder,
  showWebhookModal,
  vehicleWebhook,
  overdueReminders,
  dueSoonReminders,
  okReminders,
  unscheduledReminders,
  loadReminders,
  openAddReminderModal,
  openEditReminderModal,
  handleDeleteReminder,
  openCompleteReminder,
  onReminderCompleted,
  openWebhookModal,
} = useReminders()

function onDeleteEditedReminder(r: MaintenanceReminder) {
  showReminderModal.value = false
  handleDeleteReminder(r)
}

// Maintenance & repair history
const {
  data: allMaintenance,
  loading: loadingHistory,
  error: historyError,
  load: loadRecords,
} = useVehicleResource<any[]>(() => [], async (id) => (await api.getMaintenance(id)) ?? [])
const showMaintenanceModal = ref(false)
const editingMaintenance = ref<any | null>(null)
const { data: documents, load: loadDocuments } = useVehicleResource<ExpenseDocumentHeader[]>(() => [], async (id) => (await api.getDocuments(id)) ?? [])
const exportingBook = ref(false)
const { previewDoc, closeDocPreview, viewOrDownloadDocument } = useDocumentPreview(() => vehicleStore.activeVehicle?.id)

const serviceRecords = computed(() =>
  allMaintenance.value
    .filter((m) => m.category === 'MAINTENANCE' || m.category === 'REPAIR')
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()),
)
const serviceTotal = computed(() => serviceRecords.value.reduce((sum, m) => sum + amountInBase(Number(m.amount || 0), m, vehicleStore.currency), 0))
const loadError = computed(() => (activeTab.value === 'REMINDERS' ? remindersError.value : historyError.value))

async function loadHistory(silent = false) {
  await Promise.all([loadRecords(silent), loadDocuments(true)])
}

function openAddMaintenance() {
  editingMaintenance.value = null
  showMaintenanceModal.value = true
}

function openEditMaintenance(m: any) {
  editingMaintenance.value = m
  showMaintenanceModal.value = true
}

function removeMaintenance(m: any) {
  const vehicleOfRecord = vehicle.value?.id
  if (!vehicleOfRecord) return
  const index = allMaintenance.value.findIndex((x) => x.id === m.id)
  deleteWithUndo({
    message: t('expenses.expensesView.costDeleted'),
    hide: () => {
      allMaintenance.value = allMaintenance.value.filter((x) => x.id !== m.id)
    },
    restore: () => {
      if (vehicle.value?.id !== vehicleOfRecord || allMaintenance.value.some((x) => x.id === m.id)) return
      const next = [...allMaintenance.value]
      next.splice(Math.min(Math.max(index, 0), next.length), 0, m)
      allMaintenance.value = next
    },
    commit: () => api.deleteMaintenance(vehicleOfRecord, m.id),
    committed: () => void loadHistory(true),
    onError: (err: any) => void showAlert(t('common.errorWithMessage', { message: err?.message ?? '' }), t('shell.confirm.error'), 'danger'),
  })
}

async function downloadServiceBook() {
  if (!vehicle.value || exportingBook.value) return
  exportingBook.value = true
  try {
    const { blob, filename } = await api.downloadServiceBook(vehicle.value.id, { attachments: true })
    saveBlob(blob, filename)
  } catch (err: any) {
    void showAlert(t('common.errorWithMessage', { message: err?.message ?? '' }), t('shell.confirm.error'), 'danger')
  } finally {
    exportingBook.value = false
  }
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString(intlLocale(), { day: 'numeric', month: 'short', year: 'numeric' })
}

async function loadCurrent(silent = false) {
  if (activeTab.value === 'REMINDERS') await loadReminders(silent)
  else await loadHistory(silent)
}

useRefreshHandler(() => loadCurrent(true))

watch(
  () => [vehicle.value?.id, activeTab.value, vehicleStore.lastSyncTimestamp],
  () => {
    void loadCurrent()
  },
)

onMounted(() => {
  void loadCurrent()
})
</script>

<template>
  <div v-if="vehicle" class="space-y-6">
    <PageHeader :title="$t('shell.nav.maintenance')" :icon="Wrench">
      {{ $t('expenses.expensesView.maintenanceSubtitle') }}
      <template #actions>
        <div v-if="activeTab === 'REMINDERS' && vehicleStore.canEdit" class="flex items-center gap-2">
          <button type="button" class="btn btn-lg btn-primary" @click="openAddReminderModal()">
            <Plus class="w-4 h-4" />
            {{ $t('expenses.expensesView.newReminder') }}
          </button>
        </div>
        <div v-else-if="activeTab === 'HISTORY'" class="flex items-center gap-2">
          <button
            v-if="serviceRecords.length > 0"
            type="button"
            :disabled="exportingBook"
            class="btn btn-lg btn-secondary"
            :title="$t('expenses.maintenancePanel.serviceBookShort')"
            :aria-label="$t('expenses.maintenancePanel.serviceBook')"
            @click="downloadServiceBook"
          >
            <Download class="w-4 h-4" aria-hidden="true" />
            <span class="hidden sm:inline">{{ $t('expenses.maintenancePanel.serviceBook') }}</span>
            <span class="sm:hidden">PDF</span>
          </button>
          <button v-if="vehicleStore.canEdit" type="button" class="btn btn-lg btn-primary" @click="openAddMaintenance">
            <Plus class="w-4 h-4" />
            {{ $t('expenses.expensesView.add') }}
          </button>
        </div>
      </template>
    </PageHeader>

    <div v-if="!vehicleStore.canEdit" class="p-3.5 card flex items-center gap-3 text-xs text-slate-400">
      <Eye class="w-4 h-4 text-slate-400 shrink-0" />
      <span>{{ $t('expenses.expensesView.youAreViewingThisVehicle') }} <strong>{{ $t('expenses.expensesView.readOnly') }}</strong>{{ $t('expenses.expensesView.modeAdditionsAndChangesAre') }}</span>
    </div>

    <TabBar :model-value="activeTab" :tabs="tabs" :label="$t('shell.nav.maintenance')" id-prefix="maintenance-tab" @update:model-value="switchTab($event as MaintenanceTab)" />

    <LoadError v-if="loadError !== null" :message="loadError" @retry="loadCurrent()" />

    <!-- TAB 1: REMINDERS -->
    <RemindersPanel
      v-if="activeTab === 'REMINDERS' && (loadError === null || reminders.length > 0)"
      :reminders="reminders"
      :overdue-reminders="overdueReminders"
      :due-soon-reminders="dueSoonReminders"
      :ok-reminders="okReminders"
      :unscheduled-reminders="unscheduledReminders"
      :loading-reminders="loadingReminders"
      :vehicle-webhook="vehicleWebhook"
      @open-webhook="openWebhookModal"
      @add="openAddReminderModal"
      @edit="openEditReminderModal"
      @complete="openCompleteReminder"
      @reload="loadReminders(true)"
    />

    <!-- TAB 2: SERVICE HISTORY -->
    <div v-else-if="activeTab === 'HISTORY' && (loadError === null || serviceRecords.length > 0)" class="space-y-3">
      <ListSkeleton v-if="loadingHistory" :rows="4" />
      <EmptyState v-else-if="!serviceRecords.length" :icon="Wrench" :title="$t('expenses.maintenancePanel.noMaintenanceExpense')">
        <template v-if="vehicleStore.canEdit" #actions>
          <button type="button" class="btn btn-primary" @click="openAddMaintenance">
            <Plus class="w-4 h-4" />
            {{ $t('expenses.expensesView.add') }}
          </button>
        </template>
      </EmptyState>
      <div v-else class="space-y-3">
        <ListSummary
          :chips="[{ label: $t('expenses.costHistory.total'), value: formatAmount(serviceTotal, vehicleStore.currency) }]"
        >
          {{ $t('expenses.maintenancePanel.count', { n: serviceRecords.length }, serviceRecords.length) }}
        </ListSummary>
        <div class="space-y-2">
          <SwipeToDelete
            v-for="m in serviceRecords"
            :key="m.id"
            :disabled="!vehicleStore.canEdit"
            @delete="removeMaintenance(m)"
          >
            <component
              :is="vehicleStore.canEdit ? 'button' : 'div'"
              :type="vehicleStore.canEdit ? 'button' : undefined"
              class="card flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors"
              :class="vehicleStore.canEdit ? 'hover:bg-slate-800/60' : ''"
              @click="vehicleStore.canEdit ? openEditMaintenance(m) : undefined"
            >
              <div class="min-w-0 flex-1">
                <p class="truncate text-sm font-semibold text-white">{{ m.description }}</p>
                <p class="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-400">
                  <span>{{ formatDate(m.date) }}</span>
                  <span v-if="m.odometer">· {{ formatDistance(m.odometer) }}</span>
                  <span>· {{ $t(`expenses.categories.${m.category}`) }}</span>
                  <Paperclip v-if="m.document_id" class="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                </p>
              </div>
              <span class="shrink-0 text-sm font-bold tabular-nums text-white">
                {{ formatAmount(Number(m.amount || 0), m.currency || vehicleStore.currency) }}
              </span>
            </component>
          </SwipeToDelete>
        </div>
      </div>
    </div>

    <ReminderModal
      v-model:open="showReminderModal"
      :vehicle-id="vehicleId"
      :editing="editingReminder"
      :preset="reminderPreset"
      :current-odometer="currentOdometer"
      @saved="loadReminders(true)"
      @delete="onDeleteEditedReminder"
    />

    <CompleteReminderModal
      v-model:open="showCompleteReminderModal"
      :vehicle-id="vehicleId"
      :reminder="completingReminder"
      :current-odometer="currentOdometer"
      @saved="onReminderCompleted"
    />

    <WebhookModal
      v-model:open="showWebhookModal"
      :vehicle-id="vehicleId"
      v-model:webhook="vehicleWebhook"
    />

    <MaintenanceModal
      v-model:open="showMaintenanceModal"
      :vehicle-id="vehicleId"
      :editing="editingMaintenance"
      :documents="documents"
      :maintenance-expenses="allMaintenance"
      :current-odometer="currentOdometer"
      default-category="MAINTENANCE"
      @saved="loadHistory(true)"
      @document-added="(d: ExpenseDocumentHeader) => documents.unshift(d)"
      @view-document="viewOrDownloadDocument"
    />

    <DocumentPreviewModal :preview-doc="previewDoc" @close="closeDocPreview" />
  </div>
</template>
