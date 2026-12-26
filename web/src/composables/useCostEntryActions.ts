import { ref } from 'vue'
import { api, type CostEntryLine, type ExpenseDocumentHeader, type MaintenanceExpense, type TollInvoiceMonth } from '@/services/api'
import { useVehicleStore } from '@/stores/vehicle'
import { useConfirm } from '@/composables/useConfirm'
import { deleteWithUndo } from '@/composables/useUndoableDelete'
import { useRecordDeletion } from '@/composables/useRecordDeletion'
import { entryKey, entryTarget } from '@/utils/costEntries'
import { t } from '@/i18n'

/**
 * What the Costs page does with a line: open the record it comes from in its own form (read from the server by id, a
 * page of the journal holds only the figures), and delete it with a way back. `hide`/`restore` take the line off the
 * page and put it back; `reload` reads the journal again once the server has changed.
 */
export function useCostEntryActions(hooks: { hide: (id: string) => void; restore: (id: string) => void; reload: () => unknown; hideInvoiceMonth?: (month: string) => void; restoreInvoiceMonth?: (month: string) => void }) {
  const vehicleStore = useVehicleStore()
  const { showAlert } = useConfirm()
  const { removeRecords } = useRecordDeletion()
  const showToll = ref(false)
  const showMaintenance = ref(false)
  const showCharge = ref(false)
  const showFuel = ref(false)
  const showTollInvoice = ref(false)
  // The month whose invoice form is open: its invoice if it has one, and what the trips recorded
  const invoiceRow = ref<TollInvoiceMonth | null>(null)
  // The journal line the fill-up sheet was opened from: the sheet's own Delete takes that line off the page
  let fuelEntryId = ''
  // The same for the charge detail
  let chargeEntryId = ''
  const editing = ref<any | null>(null)
  const documents = ref<ExpenseDocumentHeader[]>([])
  // The earlier maintenance entries, read when a new one is added: they suggest descriptions and close a revision
  const maintenanceExpenses = ref<MaintenanceExpense[]>([])

  const fail = (err: any) => void showAlert(t('common.errorWithMessage', { message: err?.message ?? '' }), t('shell.confirm.error'), 'danger')

  async function loadDocuments(vehicleId: string) {
    try {
      documents.value = await api.getDocuments(vehicleId)
    } catch (err) {
      console.error('Failed to load documents', err)
    }
  }

  /** Opens the maintenance form empty, for a new entry. */
  async function addMaintenance() {
    const vehicle = vehicleStore.activeVehicle
    if (!vehicle) return
    editing.value = null
    showMaintenance.value = true
    void loadDocuments(vehicle.id)
    try {
      maintenanceExpenses.value = await api.getMaintenance(vehicle.id)
    } catch (err) {
      console.error('Failed to load the maintenance entries', err)
    }
  }

  /** Opens an existing maintenance / recurring record directly for editing. */
  function openMaintenanceRecord(record: MaintenanceExpense) {
    const vehicle = vehicleStore.activeVehicle
    if (!vehicle) return
    editing.value = record
    showMaintenance.value = true
    void loadDocuments(vehicle.id)
  }

  /** Opens the toll/parking/ferry form empty, for a new entry. */
  function addToll() {
    const vehicle = vehicleStore.activeVehicle
    if (!vehicle) return
    editing.value = null
    showToll.value = true
    void loadDocuments(vehicle.id)
  }

  /** Opens the charge form empty, for a new entry. */
  function addCharge() {
    const vehicle = vehicleStore.activeVehicle
    if (!vehicle) return
    editing.value = null
    chargeEntryId = ''
    showCharge.value = true
    void loadDocuments(vehicle.id)
  }

  /** Opens the fuel fill-up form empty, for a new entry. */
  function addFuel() {
    if (!vehicleStore.activeVehicle) return
    editing.value = null
    fuelEntryId = ''
    showFuel.value = true
  }

  /** There is no read of one fill-up: it is found in the vehicle's fill-ups, which carry its version. */
  async function readFuelLog(vehicleId: string, id: string) {
    const res = await api.getFuelLogs(vehicleId)
    const log = (res?.logs ?? []).find((l: any) => l.id === id)
    if (!log) throw new Error(t('manual.fuelLogsPanel.notFound'))
    return log
  }

  /** There is no read of one invoice: it is found among the vehicle's latest months, which carry its version. */
  async function readInvoiceRow(vehicleId: string, id: string): Promise<TollInvoiceMonth> {
    const res = await api.getTollInvoices(vehicleId, 60)
    const row = res.months.find((m) => m.invoice?.id === id)
    if (!row) throw new Error(t('costs.tollInvoice.loadError'))
    return row
  }

  /** The Delete of the invoice form: the month reads as without invoice at once, with an Undo. */
  function removeInvoice(row: TollInvoiceMonth) {
    const vehicle = vehicleStore.activeVehicle
    if (!vehicle || !row.invoice) return
    const { month, version } = { month: row.month, version: row.invoice.version }
    deleteWithUndo({
      message: t('costs.tollInvoice.deleted'),
      hide: () => hooks.hideInvoiceMonth?.(month),
      restore: () => hooks.restoreInvoiceMonth?.(month),
      commit: () => api.deleteTollInvoice(vehicle.id, month, version),
      committed: () => void hooks.reload(),
      onError: fail,
    })
  }

  /** Opens the invoice form on a month of the card. */
  function openInvoice(row: TollInvoiceMonth) {
    invoiceRow.value = row
    showTollInvoice.value = true
  }

  async function open(entry: CostEntryLine) {
    const vehicle = vehicleStore.activeVehicle
    const target = entryTarget(entry)
    if (!vehicle || target.type !== 'edit') return
    try {
      if (target.modal === 'tollInvoice') {
        openInvoice(await readInvoiceRow(vehicle.id, target.id))
        return
      }
      if (target.modal === 'fuel') {
        const record = await readFuelLog(vehicle.id, target.id)
        editing.value = record
        fuelEntryId = entryKey(entry)
        showFuel.value = true
        return
      }
      const [record] = await Promise.all([
        target.modal === 'charge' ? api.getCharge(vehicle.id, target.id) : target.modal === 'toll' ? api.getDriveExpense(vehicle.id, target.id) : api.getMaintenanceExpense(vehicle.id, target.id),
        loadDocuments(vehicle.id),
      ])
      editing.value = record
      if (target.modal === 'charge') {
        chargeEntryId = entryKey(entry)
        showCharge.value = true
      }
      else if (target.modal === 'toll') showToll.value = true
      else showMaintenance.value = true
    } catch (err) {
      fail(err)
    }
  }

  /** A charge reported by TeslaMate is refused by the shared deletion; the line is hidden and restored by its journal id. */
  async function remove(entry: CostEntryLine, id: string) {
    const vehicle = vehicleStore.activeVehicle
    const target = entryTarget(entry)
    if (!vehicle || target.type !== 'edit') return
    if (target.modal === 'charge' || target.modal === 'fuel') {
      return removeFromJournal(target.modal === 'charge' ? 'charge' : 'fuel_log', target.id, id)
    }
    if (target.modal === 'tollInvoice') {
      let row: TollInvoiceMonth
      try {
        row = await readInvoiceRow(vehicle.id, target.id)
      } catch (err) {
        return fail(err)
      }
      const { month, invoice } = { month: row.month, invoice: row.invoice! }
      return deleteWithUndo({
        message: t('costs.tollInvoice.deleted'),
        hide: () => hooks.hide(id),
        restore: () => hooks.restore(id),
        commit: () => api.deleteTollInvoice(vehicle.id, month, invoice.version),
        committed: () => void hooks.reload(),
        onError: fail,
      })
    }
    const erase = target.modal === 'toll' ? api.deleteDriveExpense : api.deleteMaintenance
    deleteWithUndo({
      message: t('expenses.expensesView.costDeleted'),
      hide: () => hooks.hide(id),
      restore: () => hooks.restore(id),
      commit: () => erase(vehicle.id, target.id),
      committed: () => void hooks.reload(),
      onError: fail,
    })
  }

  function removeFromJournal(kind: 'charge' | 'fuel_log', recordId: string, id: string) {
    return removeRecords({ kind, items: [{ id: recordId }], place: { hide: () => hooks.hide(id), restore: () => hooks.restore(id) }, reload: hooks.reload })
  }

  /** The Delete of the fill-up sheet: the sheet closes and the line goes with the same Undo. */
  function removeOpenedFuel(log: { id: string }) {
    showFuel.value = false
    if (fuelEntryId) return removeFromJournal('fuel_log', log.id, fuelEntryId)
  }

  /** The Delete of the charge detail: the line goes with the same Undo, and a synchronised charge is refused by the shared deletion. */
  function removeOpenedCharge(charge: { id: string }) {
    if (chargeEntryId) return removeFromJournal('charge', charge.id, chargeEntryId)
  }

  function onDocumentAdded(doc: ExpenseDocumentHeader) {
    documents.value.unshift(doc)
  }

  return { showTollInvoice, invoiceRow, openInvoice, removeInvoice, showToll, showMaintenance, showCharge, showFuel, removeOpenedFuel, removeOpenedCharge, editing, documents, maintenanceExpenses, open, openMaintenanceRecord, addMaintenance, addToll, addCharge, addFuel, remove, onDocumentAdded }
}
