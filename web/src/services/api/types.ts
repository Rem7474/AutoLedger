// Shared API response and request types.
import type { VehicleCapabilities } from '@/utils/capabilities'

export interface QueuedResult {
  queued: true
}

export type VehicleRole = 'OWNER' | 'EDITOR' | 'VIEWER'

/** A vehicle the user owns or is a member of. The secrets of its TeslaMate connection are never sent. */
export interface Vehicle {
  id: string
  version: number
  user_id: string
  role?: VehicleRole
  name: string
  make: string
  model: string
  vin?: string | null
  powertrain: string
  /** ISO 4217 code, fixed at the creation of the vehicle. */
  currency: string
  current_odometer: number
  telemetry_mode: string
  teslamate_car_id?: number | null
  teslamate_api_url?: string | null
  teslamate_auth_type: 'NONE' | 'BEARER' | 'BASIC'
  teslamate_basic_user?: string | null
  teslamate_grafana_url?: string | null
  teslamate_url?: string | null
  estimated_kwh_100km?: number | null
  estimated_price_per_kwh?: number | null
  /** Share of the distance driven on electricity (0 to 1) the owner accepted for a plug-in hybrid. */
  hybrid_electric_share?: number | null
  hybrid_fuel_l_100km?: number | null
  battery_usable_kwh?: number | null
  default_driver_id?: string | null
  tariff_plan_id?: string | null
  is_home_charger_default: boolean
  toll_detection: 'auto' | 'on' | 'off'
  toll_detection_active: boolean
  capabilities: VehicleCapabilities
  disabled_modules: string[]
  created_at: string
  updated_at: string
}

export interface Charge {
  id: string
  version: number
  vehicle_id: string
  teslamate_charge_id?: number | null
  date: string
  end_date?: string | null
  address?: string | null
  /** A place chosen for this session; otherwise its address decides. */
  place_id: string | null
  kwh_added: number
  kwh_used?: number | null
  /** `null` when unknown; 0 is a known cost (free charging) unless `cost_to_review`. */
  cost: number | null
  cost_source: string
  cost_to_review: boolean
  cost_reviewed_at?: string | null
  currency: string
  fx_rate?: number | null
  odometer?: number | null
  start_battery_level?: number | null
  end_battery_level?: number | null
  is_manual: boolean
  notes?: string | null
  document_id?: string | null
  document_filename?: string | null
  origin: string
  created_at: string
}

export interface ChargeList {
  charges: Charge[]
  total: number
  page: number
  limit: number
  charges_without_cost: number
}

/** A toll, a parking fee or another expense of a trip. */
export interface DriveExpense {
  id: string
  version: number
  vehicle_id: string
  trip_group_id?: string | null
  trip_group_name?: string | null
  drive_id?: string | null
  drive_title?: string | null
  trip_group_drive_ids?: string[]
  type: string
  amount: number
  currency: string
  fx_rate?: number | null
  /** The share of a trip's expense that falls on the drive asked for. */
  allocated_amount?: number | null
  date: string
  notes?: string | null
  document_id?: string | null
  document_filename?: string | null
  source: string
  created_at: string
}

export interface MaintenanceExpense {
  id: string
  version: number
  vehicle_id: string
  category: string
  amount: number
  currency: string
  fx_rate?: number | null
  date: string
  odometer?: number | null
  is_recurring: boolean
  recurrence_interval_months?: number | null
  recurrence_end_date?: string | null
  amortization_mode: string
  coverage_km?: number | null
  coverage_months?: number | null
  closes_maintenance_id?: string | null
  description: string
  document_id?: string | null
  document_filename?: string | null
  created_at: string
  updated_at: string
}

/** What a save sends: the fields of the record, and the version it was read at so that a newer one is not overwritten. */
type SaveInput<T> = Partial<Omit<T, 'id' | 'version' | 'vehicle_id' | 'created_at' | 'updated_at'>> & { expected_version?: number }
export type ChargeInput = SaveInput<Charge>
/** `drive_ids` groups several drives in a new trip that carries the expense. */
export type DriveExpenseInput = SaveInput<DriveExpense> & { drive_ids?: string[] }
export type MaintenanceExpenseInput = SaveInput<MaintenanceExpense>
export type VehicleInput = SaveInput<Vehicle> & { teslamate_api_key?: string; teslamate_basic_pass?: string }

export interface AuthConfig {
  registration_enabled: boolean
  needs_onboarding: boolean
  user_count: number
  oidc_enabled: boolean
  oidc_provider_name: string
  demo?: boolean
  demo_email?: string
  demo_password?: string
}

export interface ExpenseDocumentHeader {
  id: string
  vehicle_id: string
  filename: string
  mime_type: string
  file_size: number
  description?: string | null
  linked_expenses_count: number
  created_at: string
}

export interface MaintenanceReminder {
  id: string
  version: number
  vehicle_id: string
  title: string
  category: string
  interval_km?: number | null
  interval_months?: number | null
  scheduled_date?: string | null
  repeat_yearly?: boolean
  last_service_odometer?: number | null
  last_service_date?: string | null
  maintenance_id?: string | null
  maintenance?: { id: string; date: string; category: string; description: string; odometer?: number | null } | null
  lead_km: number
  lead_days: number
  webhook_enabled: boolean
  last_notified_at?: string | null
  last_notified_odometer?: number | null
  observed_interval_km?: number | null
  observed_interval_months?: number | null
  created_at: string
  updated_at: string
  status: 'OK' | 'DUE_SOON' | 'OVERDUE'
  remaining_km?: number | null
  remaining_days?: number | null
  due_odometer?: number | null
  due_date?: string | null
}

export interface ReminderTemplate {
  id: string
  name: string
  items: { title: string; category: string; interval_km: number | null; interval_months: number | null; lead_km: number; lead_days: number }[]
}

export interface VehicleWebhook {
  id: string
  vehicle_id: string
  url: string
  type: string
  enabled: boolean
  created_at: string
  updated_at: string
}

// API Tokens
/** What a token may do: push events and read the Home Assistant views, only read, or both ways for Home Assistant (push, and read the figures). */
export type APITokenScope = 'ingest' | 'read' | 'homeassistant'

/** What an assistant sends the user to the consent page with (RFC 6749 §4.1.1 and PKCE). */
export interface OAuthAuthorizeParams {
  client_id: string
  redirect_uri: string
  response_type: string
  code_challenge: string
  code_challenge_method: string
  scope?: string
  state?: string
  resource?: string
}

export interface OAuthAuthorizePreview {
  client_name: string
  /** Where the approval sends the user back: a host, or the scheme of an application. */
  redirect_host: string
  scope: string
  /** The vehicles the user can limit the access to. */
  vehicles: { id: string; name: string; role: string }[]
}

export interface APITokenInfo {
  id: string
  name: string
  token_prefix: string
  /** An assistant's grant can also be 'write'; a token created from the account page is 'ingest', 'read' or 'homeassistant'. */
  scope: APITokenScope | 'write'
  /** True for a grant an assistant obtained by OAuth; expires_at is then when it lapses unless renewed. */
  oauth: boolean
  /** The only vehicles the token can read; null is every vehicle of the account. */
  vehicle_ids: string[] | null
  last_used_at: string | null
  expires_at: string | null
  created_at: string
}

/** One call an assistant made with an access. What was asked and answered is not kept. */
export interface APITokenCall {
  at: string
  tool: string
  /** Set when the call named a vehicle by id. */
  vehicle_id: string | null
  outcome: 'ok' | 'error'
  duration_ms: number
}

export interface APITokenCreatedResponse {
  token: string
  info: APITokenInfo
}

// Tariffs & Public Charging
export interface TimeWindow {
  start_time: string
  end_time: string
  days_of_week?: number[]
}

export interface TariffBand {
  name: string
  rate_cents: number
}

export interface TariffRule {
  days?: number[] | null
  start: string
  end: string
  band: string
}

export interface MileageRate {
  id: string
  label: string
  year: number
  from_km: number
  to_km: number | null
  rate_per_km: number
}

export interface TariffPlan {
  id: string
  version: number
  user_id: string
  name: string
  plan_type: 'FLAT' | 'TIME_OF_USE' | 'BANDS'
  currency: string
  bands?: TariffBand[] | null
  rules?: TariffRule[] | null
  default_band?: string | null
  standing_charge_cents?: number | null
  valid_from?: string | null
  valid_to?: string | null
  flat_rate_cents?: number | null
  peak_rate_cents?: number | null
  offpeak_rate_cents?: number | null
  time_windows?: TimeWindow[] | null
  is_default: boolean
  created_at: string
  updated_at: string
}

// Public charging amounts are currency units on the wire, like other money fields in the API.
export interface PublicChargingRates {
  connection_fee: number
  price_per_kwh: number
  price_per_minute: number
  idle_fee_per_minute: number
  idle_grace_minutes: number
}

export interface PublicChargingPreset extends PublicChargingRates {
  id: string
  user_id: string
  name: string
  currency: string
  created_at: string
}

export interface PublicChargingCalculationRequest extends PublicChargingRates {
  kwh: number
  charging_minutes: number
  total_plugged_minutes: number
}

export interface PublicChargingBreakdown {
  connection_cost: number
  energy_cost: number
  duration_cost: number
  idle_minutes: number
  idle_cost: number
  total_cost: number
}

// Pending Charges ("Recharges à qualifier")
export interface PendingCharge {
  id: string
  user_id: string
  source: string
  charger_name?: string | null
  start_time: string
  end_time: string
  energy_kwh: number
  location: string
  raw_data?: Record<string, any> | null
  created_at: string
}

export interface AssignPendingChargeRequest {
  vehicle_id: string
  driver_id?: string | null
}

// Household Fleet Dashboard
export interface FleetMonthlyCost {
  month: string
  total_cost: number
  energy_cost: number
  other_cost: number
  distance_km: number
  by_vehicle: Record<string, number>
}

export interface VehicleFleetMetric {
  vehicle_id: string
  name: string
  make: string
  model: string
  currency: string
  current_odometer: number
  month_distance_km: number
  month_cost: number
  /** `null` when unknown; 0 is a known cost (free charging). */
  energy_cost_per_100km: number | null
  powertrain: string
  /** `null` while the vehicle has no distance to divide by. */
  running_cost_per_km: number | null
  full_cost_per_km: number | null
  kwh_per_100km: number | null
  liters_per_100km: number | null
  annual_cost: number | null
  completeness_pct: number
  comparable: boolean
  /** False when the vehicle was bought but its depreciation is not entered: shown, not ranked. */
  depreciation_known: boolean
}

export interface VehiclePerson {
  id: string
  vehicle_id: string
  name: string
  user_id: string | null
  user_email: string | null
  is_default: boolean
}

export interface MemberKmShare {
  person_id: string
  display_name: string
  distance_km: number
  percentage: number
}

export interface FleetCurrencyTotal {
  currency: string
  vehicle_count: number
  current_month_cost: number
}

export interface FleetSummaryResponse {
  total_vehicles: number
  /** Currency of the budget and of the figures below: vehicles in another currency are only in `totals`. */
  currency: string
  /** Cost of the month in progress, one line per currency. */
  totals: FleetCurrencyTotal[]
  /** Month in progress (YYYY-MM) in the reporting timezone. */
  current_month: string
  current_month_cost: number
  monthly_budget: number | null
  /** Currency the budget was set in; null without a budget. */
  budget_currency: string | null
  current_month_distance_km: number
  current_month_energy_kwh: number
  monthly_costs: FleetMonthlyCost[]
  vehicles: VehicleFleetMetric[]
  member_km_shares: MemberKmShare[]
}

/** An amount as the read API writes it: a decimal string and its currency. */
export interface ApiAmount {
  amount: string
  currency: string
}

/** One line of the cost ledger, with the record it comes from. */
export interface CostEntryLine {
  date: string
  /** Lower case ledger category: energy, toll, parking, travel_other, maintenance, repair, insurance, subscription, tax, financing, tires, accessory, other. */
  category: string
  kind: string
  amount: ApiAmount
  note: string | null
  place: string | null
  place_category: string | null
  kwh: number | null
  litres: number | null
  recurring: boolean
  has_receipt: boolean | null
  source: string
  source_id: string
}

/** The toll total a motorway operator billed for a month; it replaces the individual tolls of that month in the totals. */
export interface TollInvoice {
  id: string
  vehicle_id: string
  /** YYYY-MM, in the reporting timezone. */
  month: string
  total: number
  note: string | null
  version: number
  updated_at: string
  /** What the tolls entered or estimated on the trips of the month add up to. */
  trip_tolls: number
  /** total - trip_tolls: positive when the invoice is higher than the trips' tolls. */
  gap: number
}

export interface TollInvoiceMonth {
  month: string
  trip_tolls: number
  invoice: TollInvoice | null
}

export interface TollInvoiceList {
  currency: string
  invoices: TollInvoice[]
  /** The latest months, the current one first, with or without an invoice. */
  months: TollInvoiceMonth[]
}

export interface CostEntriesResponse {
  vehicle_id: string
  currency: string
  count: number
  paid_total: ApiAmount
  by_category: { category: string; count: number; amount: ApiAmount }[]
  carpool_received: ApiAmount
  net_total: ApiAmount
  entries: CostEntryLine[]
  next_offset: number | null
}

export interface VehicleSheetResponse {
  reminders: MaintenanceReminder[]
  ownership: any | null
  tco: any | null
  battery_health_percent: number | null
  resale_value: number | null
  consumption_kwh_100km: number | null
  fuel_stats?: { consumption_l_100km?: number | null; avg_price_per_liter?: number | null } | null
  hybrid_share?: any | null
  tires?: any[]
  /** The sections that could not be read. */
  unavailable?: string[]
}
