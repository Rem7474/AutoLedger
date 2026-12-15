import { t } from '@/i18n'
import { formatAmount } from '@/currency'
import { formatQuantity } from '@/utils/numbers'
import { csvImportForm, type CSVExecuteResult, type CSVImportBatch, type CSVImportOptions, type CSVImportProfile, type CSVPreviewResult } from '@/services/csvImport'
import { fetchWithSessionRefresh } from '@/services/sessionFetch'
import { BASE_URL, fetchDownload, request } from './client'
import type {
  APITokenCall, APITokenCreatedResponse, APITokenInfo, APITokenScope, AssignPendingChargeRequest, CostEntriesResponse,
  ExpenseDocumentHeader, MaintenanceReminder, MileageRate, OAuthAuthorizeParams, OAuthAuthorizePreview,
  PendingCharge, PublicChargingBreakdown, PublicChargingCalculationRequest, PublicChargingPreset,
  PublicChargingRates, ReminderTemplate, TariffPlan, TollInvoice, TollInvoiceList, VehicleWebhook,
} from './types'

export const costsApi = {
  // Tires
  getTires: (vehicleId: string) => request<any[]>(`/vehicles/${vehicleId}/tires`),
  createTire: (vehicleId: string, data: any) => request<any>(`/vehicles/${vehicleId}/tires`, { method: 'POST', body: JSON.stringify(data) }),
  batchCreateTires: (vehicleId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/tires/batch`, { method: 'POST', body: JSON.stringify(data) }),
  updateTire: (vehicleId: string, tireId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/tires/${tireId}`, { method: 'PUT', body: JSON.stringify(data) }),
  quickRotateTires: (vehicleId: string, data: { mode: string; odometer: number; swap_with_pack_tire_ids?: string[] }) =>
    request<any>(`/vehicles/${vehicleId}/tires/quick-rotate`, { method: 'POST', body: JSON.stringify(data) }),
  getTireHistory: (vehicleId: string, tireId: string) =>
    request<any>(`/vehicles/${vehicleId}/tires/${tireId}/history`),
  createTireSession: (vehicleId: string, tireId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/tires/${tireId}/sessions`, { method: 'POST', body: JSON.stringify(data) }),
  updateTireSession: (vehicleId: string, tireId: string, sessionId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/tires/${tireId}/sessions/${sessionId}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteTireSession: (vehicleId: string, tireId: string, sessionId: string) =>
    request<any>(`/vehicles/${vehicleId}/tires/${tireId}/sessions/${sessionId}`, { method: 'DELETE' }),
  batchUpdateTires: (vehicleId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/tires/batch`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteTire: (vehicleId: string, tireId: string) =>
    request<any>(`/vehicles/${vehicleId}/tires/${tireId}`, { method: 'DELETE' }),
  disposeTire: (vehicleId: string, tireId: string, data: { date: string; odometer?: number | null }) =>
    request<any>(`/vehicles/${vehicleId}/tires/${tireId}/dispose`, { method: 'POST', body: JSON.stringify(data) }),
  batchDisposeTires: (vehicleId: string, data: { tire_ids: string[]; date: string; odometer?: number | null }) =>
    request<any>(`/vehicles/${vehicleId}/tires/batch-dispose`, { method: 'POST', body: JSON.stringify(data) }),
  copyTireHistory: (vehicleId: string, tireId: string, data: { target_tire_ids: string[]; copy_sessions?: boolean; copy_logs?: boolean; adapt_position?: boolean }) =>
    request<any>(`/vehicles/${vehicleId}/tires/${tireId}/copy-history`, { method: 'POST', body: JSON.stringify(data) }),
  updateTireLog: (vehicleId: string, tireId: string, logId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/tires/${tireId}/logs/${logId}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteTireLog: (vehicleId: string, tireId: string, logId: string) =>
    request<any>(`/vehicles/${vehicleId}/tires/${tireId}/logs/${logId}`, { method: 'DELETE' }),
  addTireLog: (vehicleId: string, tireId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/tires/${tireId}/logs`, { method: 'POST', body: JSON.stringify(data) }),
  rotateTires: (vehicleId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/tire-rotations`, { method: 'POST', body: JSON.stringify(data) }),

  // Expenses & Charges
  getDriveExpenses: (vehicleId: string) => request<any[]>(`/vehicles/${vehicleId}/expenses`),
  createDriveExpense: (vehicleId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/expenses`, { method: 'POST', body: JSON.stringify(data) }, t('shell.api.toll', { amount: formatAmount(Number(data.amount), data.currency ?? '') })),
  updateDriveExpense: (vehicleId: string, expenseId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/expenses/${expenseId}`, { method: 'PUT', body: JSON.stringify(data) }, t('shell.api.tollEdit')),
  getDriveExpense: (vehicleId: string, expenseId: string) => request<any>(`/vehicles/${vehicleId}/expenses/${expenseId}`),
  deleteDriveExpense: (vehicleId: string, expenseId: string) =>
    request<void>(`/vehicles/${vehicleId}/expenses/${expenseId}`, { method: 'DELETE' }),
  getMaintenance: (vehicleId: string) => request<any[]>(`/vehicles/${vehicleId}/maintenance`),
  createMaintenance: (vehicleId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/maintenance`, { method: 'POST', body: JSON.stringify(data) }, t('shell.api.expense', { description: data.description })),
  updateMaintenance: (vehicleId: string, maintenanceId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/maintenance/${maintenanceId}`, { method: 'PUT', body: JSON.stringify(data) }),
  getMaintenanceExpense: (vehicleId: string, maintenanceId: string) => request<any>(`/vehicles/${vehicleId}/maintenance/${maintenanceId}`),
  deleteMaintenance: (vehicleId: string, maintenanceId: string) =>
    request<void>(`/vehicles/${vehicleId}/maintenance/${maintenanceId}`, { method: 'DELETE' }),
  getCharges: (vehicleId: string, params: { page?: number; limit?: number; missingCost?: boolean; from?: string; to?: string; placeId?: string } = {}) => {
    const q = new URLSearchParams({ page: String(params.page || 1), limit: String(params.limit || 50) })
    if (params.missingCost) q.set('missing_cost', 'true')
    if (params.from) q.set('from', params.from)
    if (params.to) q.set('to', params.to)
    if (params.placeId) q.set('place_id', params.placeId)
    return request<any>(`/vehicles/${vehicleId}/charges?${q.toString()}`)
  },
  createCharge: (vehicleId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/charges`, { method: 'POST', body: JSON.stringify(data) }, t('shell.api.charge', { kwh: formatQuantity(Number(data.kwh_added)) })),
  updateCharge: (vehicleId: string, chargeId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/charges/${chargeId}`, { method: 'PUT', body: JSON.stringify(data) }, t('shell.api.chargeCost')),
  getCharge: (vehicleId: string, chargeId: string) => request<any>(`/vehicles/${vehicleId}/charges/${chargeId}`),
  deleteCharge: (vehicleId: string, chargeId: string) =>
    request<any>(`/vehicles/${vehicleId}/charges/${chargeId}`, { method: 'DELETE' }),
  getChargingPlaceStats: (vehicleId: string, period: { months: number } | { from: string; to: string }) => {
    const q = new URLSearchParams('months' in period ? { months: String(period.months) } : { from: period.from, to: period.to })
    return request<any>(`/vehicles/${vehicleId}/charging-place-stats?${q.toString()}`)
  },
  getEnergyOverview: (vehicleId: string, period: { months: number } | { from: string; to: string }) => {
    const q = new URLSearchParams('months' in period ? { months: String(period.months) } : { from: period.from, to: period.to })
    return request<any>(`/vehicles/${vehicleId}/energy-overview?${q.toString()}`)
  },
  getCostHistory: (vehicleId: string, kind: 'tolls' | 'service' | 'fixed') =>
    request<{ kind: string; current_month: string; months: { month: string; amount: number }[] }>(`/vehicles/${vehicleId}/cost-history?kind=${kind}`),
  getCostEntries: (vehicleId: string, params: { from?: string; to?: string; categories?: string[]; limit?: number; offset?: number } = {}) => {
    const q = new URLSearchParams()
    if (params.from) q.set('from', params.from)
    if (params.to) q.set('to', params.to)
    if (params.categories?.length) q.set('category', params.categories.join(','))
    if (params.limit) q.set('limit', String(params.limit))
    if (params.offset) q.set('offset', String(params.offset))
    return request<CostEntriesResponse>(`/vehicles/${vehicleId}/cost-entries?${q.toString()}`)
  },
  getTollInvoices: (vehicleId: string, months = 12) => request<TollInvoiceList>(`/vehicles/${vehicleId}/toll-invoices?months=${months}`),
  saveTollInvoice: (vehicleId: string, month: string, data: { total: number; note: string | null; expected_version?: number }) =>
    request<TollInvoice>(`/vehicles/${vehicleId}/toll-invoices/${month}`, { method: 'PUT', body: JSON.stringify(data) }, t('shell.api.tollInvoice')),
  deleteTollInvoice: (vehicleId: string, month: string, expectedVersion?: number) =>
    request<void>(`/vehicles/${vehicleId}/toll-invoices/${month}${expectedVersion === undefined ? '' : `?expected_version=${expectedVersion}`}`, { method: 'DELETE' }),
  getChargingPlaces: (vehicleId: string) => request<any>(`/vehicles/${vehicleId}/charging-places`),
  createChargingPlace: (vehicleId: string, data: { name: string; category: string }) =>
    request<any>(`/vehicles/${vehicleId}/charging-places`, { method: 'POST', body: JSON.stringify(data) }),
  updateChargingPlace: (vehicleId: string, placeId: string, data: { name: string; category: string }) =>
    request<any>(`/vehicles/${vehicleId}/charging-places/${placeId}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteChargingPlace: (vehicleId: string, placeId: string) =>
    request<any>(`/vehicles/${vehicleId}/charging-places/${placeId}`, { method: 'DELETE' }),
  setChargingPlaceAlias: (vehicleId: string, text: string, placeId: string | null) =>
    request<any>(`/vehicles/${vehicleId}/charging-places/aliases`, { method: 'PUT', body: JSON.stringify({ text, place_id: placeId }) }),

  getDriveExpensesForDrive: (vehicleId: string, driveId: string) =>
    request<any[]>(`/vehicles/${vehicleId}/drives/${driveId}/expenses`),

  // TCO Analytics
  getTCO: (vehicleId: string) => request<any>(`/vehicles/${vehicleId}/tco`),
  getMonthlyContributions: (vehicleId: string, month: string, category: string) =>
    request<any>(`/vehicles/${vehicleId}/tco/months/${month}/contributions?category=${encodeURIComponent(category)}`),
  // The electric share of a hybrid: the suggestion computed from the history and what the owner accepted
  getHybridShare: (vehicleId: string) => request<any>(`/vehicles/${vehicleId}/hybrid-share`),
  saveHybridShare: (vehicleId: string, data: { accept_suggestion?: boolean; electric_share?: number | null; fuel_l_100km?: number | null; battery_usable_kwh?: number | null }) =>
    request<any>(`/vehicles/${vehicleId}/hybrid-share`, { method: 'PUT', body: JSON.stringify(data) }),
  getBatteryHealth: (vehicleId: string) => request<any>(`/vehicles/${vehicleId}/battery-health`),
  saveBatteryReading: (vehicleId: string, data: { date: string; health_percent?: number; current_capacity_kwh?: number; max_capacity_kwh?: number }) =>
    request<any>(`/vehicles/${vehicleId}/battery-health`, { method: 'POST', body: JSON.stringify(data) }),
  deleteBatteryReading: (vehicleId: string, date: string) => request<void>(`/vehicles/${vehicleId}/battery-health/${date}`, { method: 'DELETE' }),
  getResidualValue: (vehicleId: string, opts: { expected_km?: number; km_share?: number; health_weight?: number }) => {
    const q = new URLSearchParams()
    for (const [k, v] of Object.entries(opts)) if (v !== undefined && !Number.isNaN(v)) q.set(k, String(v))
    return request<any>(`/vehicles/${vehicleId}/residual-value?${q}`)
  },
  getEnergyStats: (vehicleId: string) => request<any>(`/vehicles/${vehicleId}/energy-stats`),

  // EV vs ICE cost comparison (informational)
  getComparisonScenarios: () => request<any[]>('/comparison-scenarios'),
  createComparisonScenario: (data: any) =>
    request<any>('/comparison-scenarios', { method: 'POST', body: JSON.stringify(data) }),
  updateComparisonScenario: (scenarioId: string, data: any) =>
    request<any>(`/comparison-scenarios/${scenarioId}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteComparisonScenario: (scenarioId: string) =>
    request<any>(`/comparison-scenarios/${scenarioId}`, { method: 'DELETE' }),
  previewComparison: (data: any) =>
    request<any>('/comparison-scenarios/preview', { method: 'POST', body: JSON.stringify(data) }),
  getComparisonResult: (scenarioId: string) => request<any>(`/comparison-scenarios/${scenarioId}/result`),
  getComparisonPriceHistory: (vehicleId: string, fuelType: string) =>
    request<import('@/utils/energyPriceWarning').ComparisonPriceHistory>(`/comparison-scenarios/price-history?${new URLSearchParams({ vehicle_id: vehicleId, fuel_type: fuelType })}`),
  getComparisonDefaults: (vehicleId?: string, currency?: string) => {
    const params = new URLSearchParams()
    if (vehicleId) params.set('vehicle_id', vehicleId)
    if (currency) params.set('currency', currency)
    const query = params.toString()
    return request<any>(`/comparison-scenarios/defaults${query ? `?${query}` : ''}`)
  },

  // Documents & Invoices
  getDocuments: (vehicleId: string) =>
    request<ExpenseDocumentHeader[]>(`/vehicles/${vehicleId}/documents`),

  uploadDocument: async (vehicleId: string, file: File, description?: string): Promise<ExpenseDocumentHeader> => {
    const formData = new FormData()
    formData.append('file', file)
    if (description) {
      formData.append('description', description)
    }
    return request<ExpenseDocumentHeader>(`/vehicles/${vehicleId}/documents`, {
      method: 'POST',
      body: formData,
    })
  },

  deleteDocument: (vehicleId: string, docId: string) =>
    request<{ message: string }>(`/vehicles/${vehicleId}/documents/${docId}`, { method: 'DELETE' }),

  downloadDocumentBlob: async (vehicleId: string, docId: string): Promise<{ blob: Blob; filename: string }> => {
    const res = await fetchWithSessionRefresh(`${BASE_URL}/vehicles/${vehicleId}/documents/${docId}`, {
      credentials: 'include',
    })
    if (!res.ok) {
      let errorMsg = t('shell.api.documentLoadFailed')
      try {
        const errorData = await res.json()
        if (errorData && errorData.error) {
          errorMsg = errorData.error
        }
      } catch {
        // Non-JSON response
      }
      throw new Error(errorMsg)
    }
    const contentDisposition = res.headers.get('content-disposition') || ''
    let filename = 'document'
    const match = contentDisposition.match(/filename="?([^";]+)"?/)
    if (match && match[1]) {
      filename = match[1]
    }
    const blob = await res.blob()
    return { blob, filename }
  },

  downloadExport: (vehicleId: string, params: { type: string; format: string; from?: string; to?: string; tag?: string; rates?: string }): Promise<{ blob: Blob; filename: string }> => {
    const qs = new URLSearchParams({ type: params.type, format: params.format })
    if (params.from) qs.set('from', params.from)
    if (params.to) qs.set('to', params.to)
    if (params.tag) qs.set('tag', params.tag)
    if (params.rates) qs.set('rates', params.rates)
    return fetchDownload(`/vehicles/${vehicleId}/export?${qs}`, `export.${params.format}`)
  },

  downloadServiceBook: (vehicleId: string, params: { from?: string; to?: string; attachments?: boolean }): Promise<{ blob: Blob; filename: string }> => {
    const qs = new URLSearchParams()
    if (params.from) qs.set('from', params.from)
    if (params.to) qs.set('to', params.to)
    if (params.attachments) qs.set('attachments', '1')
    return fetchDownload(`/vehicles/${vehicleId}/service-book?${qs}`, 'service-book.pdf')
  },

  // Maintenance Reminders & Webhooks
  getReminders: (vehicleId: string) =>
    request<MaintenanceReminder[]>(`/vehicles/${vehicleId}/reminders`),
  createReminder: (vehicleId: string, data: any) =>
    request<MaintenanceReminder>(`/vehicles/${vehicleId}/reminders`, { method: 'POST', body: JSON.stringify(data) }, t('shell.api.reminderCreated')),
  updateReminder: (vehicleId: string, reminderId: string, data: any) =>
    request<MaintenanceReminder>(`/vehicles/${vehicleId}/reminders/${reminderId}`, { method: 'PUT', body: JSON.stringify(data) }, t('shell.api.reminderUpdated')),
  deleteReminder: (vehicleId: string, reminderId: string) =>
    request<{ success: boolean }>(`/vehicles/${vehicleId}/reminders/${reminderId}`, { method: 'DELETE' }, t('shell.api.reminderDeleted')),
  completeReminder: (vehicleId: string, reminderId: string, data: { completed_date: string; completed_odometer?: number; maintenance_id?: string }) =>
    request<MaintenanceReminder>(`/vehicles/${vehicleId}/reminders/${reminderId}/complete`, { method: 'POST', body: JSON.stringify(data) }, t('shell.api.maintenanceDone')),
  getReminderTemplates: () => request<{ templates: ReminderTemplate[] }>('/reminder-templates/'),
  createReminderTemplate: (data: { name: string; from_vehicle_id: string }) =>
    request<ReminderTemplate>('/reminder-templates/', { method: 'POST', body: JSON.stringify(data) }),
  deleteReminderTemplate: (id: string) =>
    request<{ success: boolean }>(`/reminder-templates/${id}`, { method: 'DELETE' }),
  applyReminderTemplate: (vehicleId: string, templateId: string) =>
    request<{ created: MaintenanceReminder[]; skipped: string[] }>(`/vehicles/${vehicleId}/reminders/apply-template`, {
      method: 'POST',
      body: JSON.stringify({ template_id: templateId }),
    }),
  getVehicleWebhook: (vehicleId: string) =>
    request<VehicleWebhook | null>(`/vehicles/${vehicleId}/webhook`),
  saveVehicleWebhook: (vehicleId: string, data: any) =>
    request<VehicleWebhook>(`/vehicles/${vehicleId}/webhook`, { method: 'PUT', body: JSON.stringify(data) }, t('shell.api.webhookSaved')),
  deleteVehicleWebhook: (vehicleId: string) =>
    request<{ success: boolean }>(`/vehicles/${vehicleId}/webhook`, { method: 'DELETE' }, t('shell.api.webhookDeleted')),
  testVehicleWebhook: (vehicleId: string, data: any) =>
    request<{ success: boolean; message: string }>(`/vehicles/${vehicleId}/webhook/test`, { method: 'POST', body: JSON.stringify(data) }, t('shell.api.webhookTest')),

  // API Tokens (Home Assistant & Automations)
  getAPITokens: () => request<{ tokens: APITokenInfo[] }>('/auth/tokens'),
  getAPITokenCalls: (tokenId: string) => request<{ calls: APITokenCall[] }>(`/auth/tokens/${tokenId}/calls`),
  createAPIToken: (data: { name: string; scope: APITokenScope; expires_at?: string | null }) =>
    request<APITokenCreatedResponse>('/auth/tokens', { method: 'POST', body: JSON.stringify(data) }),
  previewOAuthAuthorization: (params: OAuthAuthorizeParams) =>
    request<OAuthAuthorizePreview>(`/oauth/authorize?${new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => typeof e[1] === 'string'))}`),
  decideOAuthAuthorization: (params: OAuthAuthorizeParams, decision: 'approve' | 'deny', vehicleIds: string[] | null = null, allowWrite = false, allowRecord = false) =>
    request<{ redirect_url: string }>('/oauth/authorize', { method: 'POST', body: JSON.stringify({ ...params, decision, vehicle_ids: vehicleIds, allow_write: allowWrite, allow_record: allowRecord }) }),
  revokeAPIToken: (tokenId: string) =>
    request<{ success: boolean }>(`/auth/tokens/${tokenId}`, { method: 'DELETE' }),

  // Mileage allowance scales
  getMileageRates: () => request<{ rates: MileageRate[] }>('/mileage-rates/'),
  createMileageRate: (data: Omit<MileageRate, 'id'>) =>
    request<MileageRate>('/mileage-rates/', { method: 'POST', body: JSON.stringify(data) }),
  deleteMileageRate: (id: string) =>
    request<{ success: boolean }>(`/mileage-rates/${id}`, { method: 'DELETE' }),

  // Tariff Plans & Public Charging
  getTariffPlans: () => request<{ plans: TariffPlan[] }>('/tariffs/plans'),
  createTariffPlan: (data: Partial<TariffPlan>) =>
    request<TariffPlan>('/tariffs/plans', { method: 'POST', body: JSON.stringify(data) }),
  updateTariffPlan: (id: string, data: Partial<TariffPlan> & { expected_version?: number }) =>
    request<TariffPlan>(`/tariffs/plans/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteTariffPlan: (id: string) =>
    request<{ success: boolean }>(`/tariffs/plans/${id}`, { method: 'DELETE' }),
  calculateSessionCost: (data: { plan_id?: string; vehicle_id?: string; start_time: string; end_time: string; kwh: number }) =>
    request<{ cost: number; plan: string | null }>('/tariffs/calculate-session', { method: 'POST', body: JSON.stringify(data) }),

  getPublicPresets: () => request<{ presets: PublicChargingPreset[] }>('/tariffs/public-presets'),
  createPublicPreset: (data: Partial<PublicChargingPreset>) =>
    request<PublicChargingPreset>('/tariffs/public-presets', { method: 'POST', body: JSON.stringify(data) }),
  deletePublicPreset: (id: string) =>
    request<{ success: boolean }>(`/tariffs/public-presets/${id}`, { method: 'DELETE' }),
  calculatePublicCharge: (data: PublicChargingCalculationRequest) =>
    request<PublicChargingBreakdown>('/tariffs/calculate-public', { method: 'POST', body: JSON.stringify(data) }),

  // Pending Charges ("Recharges à qualifier")
  getPendingCharges: () => request<{ pending_charges: PendingCharge[] }>('/pending-charges'),
  assignPendingCharge: (id: string, data: AssignPendingChargeRequest) =>
    request<any>(`/pending-charges/${id}/assign`, { method: 'POST', body: JSON.stringify(data) }),
  deletePendingCharge: (id: string) =>
    request<{ success: boolean }>(`/pending-charges/${id}`, { method: 'DELETE' }),

}
