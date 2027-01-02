import { t } from '@/i18n'
import { formatAmount } from '@/currency'
import { formatDistance } from '@/units'
import { request, SESSION_CHECK, UNREACHABLE_TIMEOUT_MS } from './client'
import type { AuthConfig, FleetSummaryResponse, Vehicle, VehicleInput, VehiclePerson, VehicleSheetResponse } from './types'

export const vehiclesApi = {
  // Auth
  login: (credentials: any) => request<any>('/auth/login', { method: 'POST', body: JSON.stringify(credentials) }),
  register: (payload: any) => request<any>('/auth/register', { method: 'POST', body: JSON.stringify(payload) }),
  refresh: () => request<any>('/auth/refresh', { method: 'POST' }),
  logout: () => request<any>('/auth/logout', { method: 'POST' }),
  getMe: () => request<any>(SESSION_CHECK, { signal: AbortSignal.timeout(UNREACHABLE_TIMEOUT_MS) }),
  getSessions: () => request<any[]>('/auth/sessions'),
  revokeSession: (id: string) => request<any>(`/auth/sessions/${id}`, { method: 'DELETE' }),
  logoutAll: () => request<any>('/auth/logout-all', { method: 'POST' }),
  changePassword: (data: { current_password: string; new_password: string }) =>
    request<any>('/auth/password', { method: 'POST', body: JSON.stringify(data) }),
  updateLanguage: (language: string) => request<any>('/auth/language', { method: 'PUT', body: JSON.stringify({ language }) }),
  updateVolumeUnit: (volume_unit: string) => request<any>('/auth/volume-unit', { method: 'PUT', body: JSON.stringify({ volume_unit }) }),
  updateDistanceUnit: (distance_unit: string) => request<any>('/auth/distance-unit', { method: 'PUT', body: JSON.stringify({ distance_unit }) }),
  getAuthConfig: () => request<AuthConfig>('/auth/config'),

  // Vehicles
  getVehicles: () => request<Vehicle[]>('/vehicles'),
  getVehicleSheet: (id: string, opts?: { includeTires?: boolean }) => {
    const query = opts?.includeTires === false ? '?include_tires=false' : ''
    return request<VehicleSheetResponse>(`/vehicles/${id}/sheet${query}`)
  },
  getVehicleDashboard: (id: string, opts?: { includeTires?: boolean; includeCarpools?: boolean }) => {
    const q = new URLSearchParams()
    if (opts?.includeTires === false) q.set('include_tires', 'false')
    if (opts?.includeCarpools === false) q.set('include_carpools', 'false')
    const qs = q.toString()
    return request<any>(`/vehicles/${id}/dashboard${qs ? `?${qs}` : ''}`)
  },
  createVehicle: (data: VehicleInput) => request<Vehicle>('/vehicles', { method: 'POST', body: JSON.stringify(data) }),
  updateVehicle: (id: string, data: VehicleInput) => request<Vehicle>(`/vehicles/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteVehicle: (id: string) => request<void>(`/vehicles/${id}`, { method: 'DELETE' }),
  testTeslaMate: (id: string) => request<any>(`/vehicles/${id}/teslamate/test`, { method: 'POST' }),
  testTeslaMateRaw: (payload: any) =>
    request<any>('/vehicles/test-connection', { method: 'POST', body: JSON.stringify(payload) }),
  syncVehicle: (id: string) => request<any>(`/vehicles/${id}/sync`, { method: 'POST' }),
  getDataSources: (id: string) => request<{ teslamate_configured: boolean; activity: any[] }>(`/vehicles/${id}/data-sources`),
  getSyncStatus: (id: string) => request<any>(`/vehicles/${id}/sync`),
  getOwnership: (id: string) => request<any>(`/vehicles/${id}/ownership`),
  saveOwnership: (id: string, data: any) =>
    request<any>(`/vehicles/${id}/ownership`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteOwnership: (id: string) => request<any>(`/vehicles/${id}/ownership`, { method: 'DELETE' }),
  updateEstimatedEnergy: (id: string, data: { estimated_kwh_100km?: number | null; estimated_price_per_kwh?: number | null }) =>
    request<any>(`/vehicles/${id}/estimated-energy`, { method: 'PUT', body: JSON.stringify(data) }),
  saveVehicleModules: (id: string, disabled: string[]) =>
    request<{ disabled_modules: string[] }>(`/vehicles/${id}/modules`, { method: 'PUT', body: JSON.stringify({ disabled_modules: disabled }) }),
  getOdometerAt: (vehicleId: string, date: string) =>
    request<{ odometer: number; source: string }>(`/vehicles/${vehicleId}/odometer-at?date=${encodeURIComponent(date)}`),
  getOdometerEstimate: (vehicleId: string, date: string) =>
    request<{ odometer: number | null; source: string }>(`/vehicles/${vehicleId}/odometer-estimate?date=${encodeURIComponent(date)}`),
  getDataQuality: (vehicleId: string) => request<any>(`/vehicles/${vehicleId}/data-quality`),
  getDataAlerts: (vehicleId: string) => request<{ alerts: any[] }>(`/vehicles/${vehicleId}/data-alerts`),

  // Vehicle Members
  getVehicleMembers: (vehicleId: string) => request<any[]>(`/vehicles/${vehicleId}/members`),
  addVehicleMember: (vehicleId: string, payload: { email: string; role: string; person_id?: string }) =>
    request<any>(`/vehicles/${vehicleId}/members`, { method: 'POST', body: JSON.stringify(payload) }),
  updateVehicleMemberRole: (vehicleId: string, memberId: string, payload: { role: string }) =>
    request<any>(`/vehicles/${vehicleId}/members/${memberId}`, { method: 'PUT', body: JSON.stringify(payload) }),
  removeVehicleMember: (vehicleId: string, memberId: string) =>
    request<any>(`/vehicles/${vehicleId}/members/${memberId}`, { method: 'DELETE' }),

  // People of a vehicle (drivers, with or without an account)
  getVehiclePeople: (vehicleId: string) => request<VehiclePerson[]>(`/vehicles/${vehicleId}/people`),
  createVehiclePerson: (vehicleId: string, name: string) =>
    request<VehiclePerson>(`/vehicles/${vehicleId}/people`, { method: 'POST', body: JSON.stringify({ name }) }),
  renameVehiclePerson: (vehicleId: string, personId: string, name: string) =>
    request<VehiclePerson>(`/vehicles/${vehicleId}/people/${personId}`, { method: 'PUT', body: JSON.stringify({ name }) }),
  linkVehiclePerson: (vehicleId: string, personId: string, userId: string) =>
    request<VehiclePerson>(`/vehicles/${vehicleId}/people/${personId}/link`, { method: 'PUT', body: JSON.stringify({ user_id: userId }) }),
  setDefaultVehiclePerson: (vehicleId: string, personId: string) =>
    request<any>(`/vehicles/${vehicleId}/people/${personId}/default`, { method: 'PUT' }),
  deleteVehiclePerson: (vehicleId: string, personId: string) =>
    request<any>(`/vehicles/${vehicleId}/people/${personId}`, { method: 'DELETE' }),

  // Fuel fill-ups (combustion vehicles); the list comes with consumption figures per segment and global stats
  getFuelLogs: (vehicleId: string) => request<any>(`/vehicles/${vehicleId}/fuel-logs`),
  // A fill-up is always in the vehicle's own currency, which the payload does not carry
  createFuelLog: (vehicleId: string, data: any, currency: string) =>
    request<any>(`/vehicles/${vehicleId}/fuel-logs`, { method: 'POST', body: JSON.stringify(data) }, t('shell.api.fillUp', { amount: formatAmount(Number(data.amount), currency) })),
  updateFuelLog: (vehicleId: string, fuelLogId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/fuel-logs/${fuelLogId}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteFuelLog: (vehicleId: string, fuelLogId: string) =>
    request<any>(`/vehicles/${vehicleId}/fuel-logs/${fuelLogId}`, { method: 'DELETE' }),

  // Odometer Checkpoints
  getOdometerCheckpoints: (vehicleId: string) => request<any[]>(`/vehicles/${vehicleId}/odometer-checkpoints`),
  createOdometerCheckpoint: (vehicleId: string, data: any) =>
    request<any>(
      `/vehicles/${vehicleId}/odometer-checkpoints`,
      { method: 'POST', body: JSON.stringify(data) },
      t('shell.api.odometerReading', { distance: formatDistance(Number(data.odometer)) }),
    ),
  updateOdometerCheckpoint: (vehicleId: string, checkpointId: string, data: any) =>
    request<any>(`/vehicles/${vehicleId}/odometer-checkpoints/${checkpointId}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteOdometerCheckpoint: (vehicleId: string, checkpointId: string) =>
    request<any>(`/vehicles/${vehicleId}/odometer-checkpoints/${checkpointId}`, { method: 'DELETE' }),

  // Household Fleet Summary
  getFleetSummary: () => request<FleetSummaryResponse>('/fleet/summary'),
  setFleetBudget: (amount: number | null) => request<{ monthly_budget: number | null; budget_currency: string | null }>('/fleet/budget', { method: 'PUT', body: JSON.stringify({ amount }) }),
}
