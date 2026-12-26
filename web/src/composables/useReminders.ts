import { computed, ref } from 'vue'
import { deleteRowsWithUndo } from '@/composables/useUndoableDelete'
import { t } from '@/i18n'
import { api, type MaintenanceReminder, type VehicleWebhook } from '@/services/api'
import { useConfirm } from '@/composables/useConfirm'
import { useVehicleResource } from '@/composables/useVehicleResource'
import { useVehicleStore } from '@/stores/vehicle'
import { hasReminderSchedule, type ReminderPreset } from '@/utils/expenses'

export interface UseRemindersOptions {
  // Called after a reminder was completed together with a logged maintenance expense
  onExpenseLogged?: () => Promise<void> | void
}

// Maintenance reminders of the active vehicle, the modals that edit them, and the vehicle webhook.
export function useReminders(options: UseRemindersOptions = {}) {
  const vehicleStore = useVehicleStore()
  const { showAlert } = useConfirm()

  const {
    data: reminders,
    loading: loadingReminders,
    error: remindersError,
    load: loadReminders,
  } = useVehicleResource<MaintenanceReminder[]>(() => [], (vehicleId) => api.getReminders(vehicleId))
  const showReminderModal = ref(false)
  const editingReminder = ref<MaintenanceReminder | null>(null)
  const reminderPreset = ref<ReminderPreset | null>(null)
  const showCompleteReminderModal = ref(false)
  const completingReminder = ref<MaintenanceReminder | null>(null)
  const showWebhookModal = ref(false)
  const vehicleWebhook = ref<VehicleWebhook | null>(null)

  const overdueReminders = computed(() => reminders.value.filter((r) => r.status === 'OVERDUE'))
  const dueSoonReminders = computed(() => reminders.value.filter((r) => r.status === 'DUE_SOON'))
  const okReminders = computed(() => reminders.value.filter((r) => r.status === 'OK' && hasReminderSchedule(r)))
  const unscheduledReminders = computed(() => reminders.value.filter((r) => !hasReminderSchedule(r)))
  const urgentRemindersCount = computed(() => overdueReminders.value.length + dueSoonReminders.value.length)

  function openAddReminderModal(preset: ReminderPreset | null = null) {
    editingReminder.value = null
    reminderPreset.value = preset
    showReminderModal.value = true
  }

  function openEditReminderModal(r: MaintenanceReminder) {
    editingReminder.value = r
    reminderPreset.value = null
    showReminderModal.value = true
  }

  // The reminder goes at once and comes back with Undo, the server is asked when that time is over
  function handleDeleteReminder(r: MaintenanceReminder) {
    const vehicle = vehicleStore.activeVehicle
    if (!vehicle) return
    deleteRowsWithUndo({
      list: reminders,
      items: [r],
      key: (x) => x.id,
      message: t('expenses.expensesView.reminderDeleted'),
      remove: (x) => api.deleteReminder(vehicle.id, x.id),
      committed: () => void loadReminders(true),
      onError: (err: any) => void showAlert(t('common.errorWithMessage', { message: err.message }), t('shell.confirm.error'), 'danger'),
    })
  }

  function openCompleteReminder(r: MaintenanceReminder) {
    completingReminder.value = r
    showCompleteReminderModal.value = true
  }

  async function onReminderCompleted(expenseLogged: boolean) {
    await loadReminders(true)
    if (expenseLogged && vehicleStore.activeVehicle) await options.onExpenseLogged?.()
  }

  // The webhook is fetched before the modal opens, so it shows the saved configuration
  async function openWebhookModal() {
    if (!vehicleStore.activeVehicle) return
    try {
      vehicleWebhook.value = await api.getVehicleWebhook(vehicleStore.activeVehicle.id)
    } catch (err: any) {
      console.error('Failed to load webhook', err)
    }
    showWebhookModal.value = true
  }

  return {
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
    urgentRemindersCount,
    loadReminders,
    openAddReminderModal,
    openEditReminderModal,
    handleDeleteReminder,
    openCompleteReminder,
    onReminderCompleted,
    openWebhookModal,
  }
}
