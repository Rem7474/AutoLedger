import { t } from '@/i18n'
import { csvImportForm, type CSVExecuteResult, type CSVImportBatch, type CSVImportOptions, type CSVImportProfile, type CSVPreviewResult } from '@/services/csvImport'
import { request } from './client'

export const drivesApi = {
  // Drives
  getAddressBackfill: (vehicleId: string) =>
    request<{ geocoding_enabled: boolean; pending: number; running: boolean }>(`/vehicles/${vehicleId}/drives/address-backfill`),
  resolveDriveAddresses: (vehicleId: string) =>
    request<{ queued: number }>(`/vehicles/${vehicleId}/drives/resolve-addresses`, { method: 'POST' }),
  getDrives: (
    vehicleId: string,
    params?: {
      tag?: string
      page?: number
      limit?: number
      unqualified?: boolean
      hasToll?: boolean
      tollSource?: string
      carpool?: 'yes' | 'no' | ''
      tripGroupId?: string
      driveId?: string
      from?: string
      to?: string
      q?: string
    }
  ) => {
    const q = new URLSearchParams()
    if (params?.tag) q.set('tag', params.tag)
    if (params?.tripGroupId) q.set('trip_group_id', params.tripGroupId)
    if (params?.driveId) q.set('drive_id', params.driveId)
    if (params?.unqualified) q.set('unqualified', 'true')
    if (params?.hasToll) q.set('has_toll', 'true')
    if (params?.tollSource) q.set('toll_source', params.tollSource)
    if (params?.carpool) q.set('carpool', params.carpool)
    if (params?.page) q.set('page', params.page.toString())
    if (params?.limit) q.set('limit', params.limit.toString())
    if (params?.from) q.set('from', params.from)
    if (params?.to) q.set('to', params.to)
    if (params?.q) q.set('q', params.q)
    return request<any>(`/vehicles/${vehicleId}/drives?${q.toString()}`)
  },
  createDrive: (vehicleId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/drives`, { method: 'POST', body: JSON.stringify(data) }),
  updateDrive: (vehicleId: string, driveId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/drives/${driveId}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteDrive: (vehicleId: string, driveId: string) =>
    request<void>(`/vehicles/${vehicleId}/drives/${driveId}`, { method: 'DELETE' }),
  updateDriveDriver: (vehicleId: string, driveId: string, driverId: string | null) =>
    request<{ success: boolean }>(`/vehicles/${vehicleId}/drives/${driveId}/driver`, {
      method: 'PUT',
      body: JSON.stringify({ driver_id: driverId }),
    }),
  updateDrivesDriver: (vehicleId: string, driveIds: string[], driverId: string | null) =>
    request<{ success: boolean; updated: number }>(`/vehicles/${vehicleId}/drives/driver`, {
      method: 'PUT',
      body: JSON.stringify({ drive_ids: driveIds, driver_id: driverId }),
    }),
  previewCSVImport: (vehicleId: string, file: File, opts: CSVImportOptions) =>
    request<CSVPreviewResult>(`/vehicles/${vehicleId}/import/preview`, { method: 'POST', body: csvImportForm(file, opts) }),
  executeCSVImport: (vehicleId: string, file: File, opts: CSVImportOptions) =>
    request<CSVExecuteResult>(`/vehicles/${vehicleId}/import/execute`, { method: 'POST', body: csvImportForm(file, opts) }),
  listImportBatches: (vehicleId: string) => request<CSVImportBatch[]>(`/vehicles/${vehicleId}/import/batches`),
  undoImportBatch: (vehicleId: string, batchId: string) =>
    request<{ removed: number }>(`/vehicles/${vehicleId}/import/batches/${batchId}`, { method: 'DELETE' }),
  listImportProfiles: () => request<CSVImportProfile[]>('/import-profiles'),
  saveImportProfile: (profile: Omit<CSVImportProfile, 'id'>) =>
    request<CSVImportProfile>('/import-profiles', { method: 'POST', body: JSON.stringify(profile) }),
  deleteImportProfile: (id: string) => request<void>(`/import-profiles/${id}`, { method: 'DELETE' }),
  updateDriveTags: (vehicleId: string, driveId: string, tags: string[]) =>
    request<any>(`/vehicles/${vehicleId}/drives/${driveId}/tags`, { method: 'PATCH', body: JSON.stringify({ tags }) }),
  setChargeCostReview: (vehicleId: string, chargeId: string, reviewed: boolean) =>
    request<any>(
      `/vehicles/${vehicleId}/charges/${chargeId}/cost-review`,
      { method: 'PATCH', body: JSON.stringify({ reviewed }) },
      reviewed ? t('shell.api.chargeCostConfirmed') : undefined
    ),
  setDriveTollReview: (vehicleId: string, driveId: string, reviewed: boolean) =>
    request<any>(
      `/vehicles/${vehicleId}/drives/${driveId}/toll-review`,
      { method: 'PATCH', body: JSON.stringify({ reviewed }) },
      t('shell.api.driveNoToll')
    ),
  getTollDetection: (vehicleId: string, driveId: string) =>
    request<any>(`/vehicles/${vehicleId}/drives/${driveId}/toll-detection`),
  applyTollEstimate: (vehicleId: string, driveId: string) =>
    request<any>(`/vehicles/${vehicleId}/drives/${driveId}/apply-toll-estimate`, { method: 'POST' }),
  applyTollEstimatesBulk: (vehicleId: string, driveIds: string[]) =>
    request<any>(`/vehicles/${vehicleId}/drives/apply-toll-estimates`, { method: 'POST', body: JSON.stringify({ drive_ids: driveIds }) }),
  detectTolls: (vehicleId: string, driveId: string) =>
    request<any>(`/vehicles/${vehicleId}/drives/${driveId}/detect-tolls`, { method: 'POST' }),
  createTripGroup: (vehicleId: string, payload: { name: string; notes?: string; drive_ids: string[] }) =>
    request<any>(`/vehicles/${vehicleId}/trip-groups`, { method: 'POST', body: JSON.stringify(payload) }),
  getTripGroups: (vehicleId: string) => request<any[]>(`/vehicles/${vehicleId}/trip-groups`),
  getTripSuggestions: (vehicleId: string) => request<any[]>(`/vehicles/${vehicleId}/trip-suggestions`),
  dismissTripSuggestion: (vehicleId: string, driveIds: string[]) =>
    request<any>(
      `/vehicles/${vehicleId}/trip-suggestions/dismiss`,
      { method: 'POST', body: JSON.stringify({ drive_ids: driveIds }) },
      t('shell.api.tripSuggestionDismiss')
    ),
  updateTripGroup: (vehicleId: string, groupId: string, payload: { name: string; notes?: string | null; drive_ids?: string[]; expected_version?: number }) =>
    request<any>(`/vehicles/${vehicleId}/trip-groups/${groupId}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteTripGroup: (vehicleId: string, groupId: string, deleteExpenses = false) =>
    request<any>(`/vehicles/${vehicleId}/trip-groups/${groupId}?delete_expenses=${deleteExpenses}`, { method: 'DELETE' }),

  // Carpooling
  // One page of carpools, the latest first; `tripGroupId` keeps those of one journey. The totals are `getCarpoolSummary`.
  getCarpools: (vehicleId: string, params: { page?: number; limit?: number; tripGroupId?: string; from?: string; to?: string } = {}) => {
    const query = new URLSearchParams()
    if (params.from) query.set('from', params.from)
    if (params.to) query.set('to', params.to)
    if (params.page) query.set('page', String(params.page))
    if (params.limit) query.set('limit', String(params.limit))
    if (params.tripGroupId) query.set('trip_group_id', params.tripGroupId)
    const qs = query.toString()
    return request<{ trips: any[]; total: number; page: number; limit: number }>(`/vehicles/${vehicleId}/carpools${qs ? `?${qs}` : ''}`)
  },
  getCarpoolSummary: (vehicleId: string, range: { from?: string; to?: string } = {}) => {
    const query = new URLSearchParams()
    if (range.from) query.set('from', range.from)
    if (range.to) query.set('to', range.to)
    const qs = query.toString()
    return request<any>(`/vehicles/${vehicleId}/carpools/summary${qs ? `?${qs}` : ''}`)
  },
  getCarpool: (vehicleId: string, id: string) => request<any>(`/vehicles/${vehicleId}/carpools/${id}`),
  createCarpool: (vehicleId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/carpools`, { method: 'POST', body: JSON.stringify(data) }),
  updateCarpool: (vehicleId: string, id: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/carpools/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteCarpool: (vehicleId: string, id: string) =>
    request<any>(`/vehicles/${vehicleId}/carpools/${id}`, { method: 'DELETE' }),
  freezeCarpool: (vehicleId: string, id: string) => request<any>(`/vehicles/${vehicleId}/carpools/${id}/freeze`, { method: 'POST' }),
  unfreezeCarpool: (vehicleId: string, id: string) => request<any>(`/vehicles/${vehicleId}/carpools/${id}/unfreeze`, { method: 'POST' }),
  recalculateCarpools: (vehicleId: string, tripIds?: string[]) =>
    request<{ updated_count: number; trips: any[] }>(`/vehicles/${vehicleId}/carpools/recalculate`, {
      method: 'POST',
      body: JSON.stringify(tripIds && tripIds.length > 0 ? { trip_ids: tripIds } : {}),
    }),
  estimateCarpoolCosts: (vehicleId: string, params: { drive_id?: string; trip_group_id?: string; drive_ids?: string[]; distance_km?: number }) => {
    const q = new URLSearchParams()
    if (params.drive_id) q.set('drive_id', params.drive_id)
    if (params.trip_group_id) q.set('trip_group_id', params.trip_group_id)
    if (params.drive_ids && params.drive_ids.length > 0) q.set('drive_ids', params.drive_ids.join(','))
    if (params.distance_km !== undefined) q.set('distance_km', params.distance_km.toString())
    return request<any>(`/vehicles/${vehicleId}/carpools/estimate?${q.toString()}`)
  },

}
