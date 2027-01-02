import type { Vehicle } from '@/services/api'
import { describe, expect, it } from 'vitest'
import { formatAmount } from '@/currency'
import {
  canCharge,
  connectedVehiclesExcept,
  connectionFormFrom,
  connectionPayload,
  copiedConnection,
  canLinkTeslaMate,
  canRefuel,
  emptyOwnership,
  emptyVehicleForm,
  hasEnergyEstimate,
  isLeaseType,
  isOwnedPhase,
  isPurchaseType,
  leasePreview,
  loanPreview,
  nextTeslaMateCarId,
  nullIfEmpty,
  ownershipFormFrom,
  ownershipPayload,
  ownershipStepError,
  ownershipSummary,
  toDateInput,
  vehicleFormFrom,
  tariffSettingsPayload,
  vehicleSavePayload,
  defaultDriver,
  otherDriverName,
} from './vehicles'

const form = (over: Record<string, any> = {}) => ({ ...emptyOwnership(), ...over })

// An answer that holds only these fields: the forms fill in the others
const vehicle = (fields: Partial<Vehicle>) => fields as Vehicle

describe('nextTeslaMateCarId', () => {
  it('returns 1 when no vehicles exist or list is empty', () => {
    expect(nextTeslaMateCarId()).toBe(1)
    expect(nextTeslaMateCarId(null)).toBe(1)
    expect(nextTeslaMateCarId([])).toBe(1)
  })

  it('ignores null, undefined or non-positive IDs', () => {
    expect(nextTeslaMateCarId([{ teslamate_car_id: null }, { teslamate_car_id: undefined }, { teslamate_car_id: 0 }, { teslamate_car_id: -1 }])).toBe(1)
  })

  it('increments from max existing ID', () => {
    expect(nextTeslaMateCarId([{ teslamate_car_id: 1 }])).toBe(2)
    expect(nextTeslaMateCarId([{ teslamate_car_id: 1 }, { teslamate_car_id: 2 }])).toBe(3)
    expect(nextTeslaMateCarId([{ teslamate_car_id: 2 }, { teslamate_car_id: 5 }])).toBe(6)
  })
})

describe('vehicle form', () => {
  it('starts blank, electric, with no TeslaMate settings', () => {
    const f = emptyVehicleForm()
    expect(f.name).toBe('')
    expect(f.powertrain).toBe('EV')
    expect(f.teslamate_auth_type).toBe('NONE')
    expect(f.estimated_kwh_100km).toBeNull()
    expect(f.teslamate_car_id).toBe(1)
  })

  it('auto-increments teslamate_car_id when existing vehicles are provided', () => {
    const f1 = emptyVehicleForm([{ teslamate_car_id: 1 }])
    expect(f1.teslamate_car_id).toBe(2)

    const f2 = emptyVehicleForm([{ teslamate_car_id: 1 }, { teslamate_car_id: 2 }])
    expect(f2.teslamate_car_id).toBe(3)
  })

  it('carries the toll detection mode, falling back to automatic', () => {
    expect(emptyVehicleForm().toll_detection).toBe('auto')
    expect(vehicleFormFrom(vehicle({ name: 'M3', toll_detection: 'off' })).toll_detection).toBe('off')
    expect(vehicleFormFrom(vehicle({ name: 'M3', toll_detection: 'on' })).toll_detection).toBe('on')
    expect(vehicleFormFrom(vehicle({ name: 'M3' })).toll_detection).toBe('auto')
    expect(vehicleFormFrom(vehicle({ name: 'M3', toll_detection: 'sometimes' as 'auto' })).toll_detection).toBe('auto')
  })

  it('fills an existing vehicle, rounding the odometer and never restoring secrets', () => {
    const f = vehicleFormFrom(vehicle({ name: 'M3', current_odometer: 1234.6, teslamate_api_url: 'http://x', teslamate_auth_type: 'BASIC', teslamate_basic_user: 'me', estimated_kwh_100km: 15 }))
    expect(f.current_odometer).toBe(1235)
    expect(f.teslamate_api_key).toBe('')
    expect(f.teslamate_basic_pass).toBe('')
    expect(f.teslamate_basic_user).toBe('me')
    expect(f.estimated_price_per_kwh).toBeNull()
  })

  it('falls back to defaults for a bare vehicle', () => {
    const f = vehicleFormFrom(vehicle({ name: 'Clio' }))
    expect(f.powertrain).toBe('EV')
    expect(f.current_odometer).toBe(0)
    expect(f.teslamate_car_id).toBe(1)
    expect(f.teslamate_auth_type).toBe('NONE')
  })
})

describe('helpers', () => {
  it('turns empty inputs into null but keeps zero and false', () => {
    expect(nullIfEmpty('')).toBeNull()
    expect(nullIfEmpty(undefined)).toBeNull()
    expect(nullIfEmpty(0)).toBe(0)
    expect(nullIfEmpty('abc')).toBe('abc')
  })

  it('formats dates for date inputs', () => {
    expect(toDateInput('2026-05-02T10:00:00Z')).toBe('2026-05-02')
    expect(toDateInput(null)).toBe('')
    expect(toDateInput(undefined)).toBe('')
  })
})

describe('contract form', () => {
  it('starts a new contract at the vehicle odometer', () => {
    expect(ownershipFormFrom(null, { current_odometer: 1500.4 }).start_odometer).toBe(1500)
    expect(ownershipFormFrom(null, null).start_odometer).toBeNull()
  })

  it('fills the saved contract with date inputs and defaults for missing fields', () => {
    const f = ownershipFormFrom({ acquisition_type: 'LOAN', start_date: '2024-03-01T00:00:00Z', purchase_price: 45000, option_exercised_date: null }, null)
    expect(f.start_date).toBe('2024-03-01')
    expect(f.option_exercised_date).toBe('')
    expect(f.purchase_price).toBe(45000)
    expect(f.lease_includes_tires).toBe(false)
  })

  it('sends empty numeric fields as null and keeps booleans', () => {
    const payload = ownershipPayload(form({ purchase_price: '' as any, loan_rate_pct: 4.5, lease_includes_tires: true, end_date: '' }))
    expect(payload.purchase_price).toBeNull()
    expect(payload.end_date).toBeNull()
    expect(payload.loan_rate_pct).toBe(4.5)
    expect(payload.lease_includes_tires).toBe(true)
    expect(payload.lease_includes_insurance).toBe(false)
  })
})

describe('contract types', () => {
  it('tells purchases from leases', () => {
    expect(isPurchaseType({ acquisition_type: 'CASH' })).toBe(true)
    expect(isPurchaseType({ acquisition_type: 'LOAN' })).toBe(true)
    expect(isPurchaseType({ acquisition_type: 'LOA' })).toBe(false)
    expect(isLeaseType({ acquisition_type: 'LLD' })).toBe(true)
    expect(isLeaseType({ acquisition_type: 'CASH' })).toBe(false)
  })

  it('owns the car once bought, or once a LOA purchase option is exercised', () => {
    expect(isOwnedPhase({ acquisition_type: 'CASH', option_exercised_date: '' })).toBe(true)
    expect(isOwnedPhase({ acquisition_type: 'LOA', option_exercised_date: '' })).toBe(false)
    expect(isOwnedPhase({ acquisition_type: 'LOA', option_exercised_date: '2026-05-01' })).toBe(true)
    expect(isOwnedPhase({ acquisition_type: 'LLD', option_exercised_date: '2026-05-01' })).toBe(false)
  })
})

describe('loanPreview', () => {
  it('needs an amount and a duration', () => {
    expect(loanPreview(form())).toBeNull()
    expect(loanPreview(form({ loan_amount: 10000 }))).toBeNull()
  })

  it('splits a zero-rate loan evenly', () => {
    const p = loanPreview(form({ loan_amount: 12000, loan_duration_months: 24, loan_rate_pct: 0 }))!
    expect(p.payment).toBe(500)
    expect(p.totalInterest).toBe(0)
    expect(p.totalCost).toBe(0)
  })

  it('computes the annuity, the interest and the total with insurance and fees', () => {
    const p = loanPreview(form({ loan_amount: 30000, loan_duration_months: 60, loan_rate_pct: 4.5, loan_insurance_monthly: 20, loan_fees: 300 }))!
    expect(p.payment).toBeCloseTo(559.3, 1)
    expect(p.totalInterest).toBeCloseTo(p.payment * 60 - 30000, 6)
    expect(p.totalCost).toBeCloseTo(p.totalInterest + 20 * 60 + 300, 6)
  })
})

describe('leasePreview', () => {
  it('needs a rent and a duration', () => {
    expect(leasePreview(form())).toBeNull()
    expect(leasePreview(form({ lease_monthly_rent: 300 }))).toBeNull()
  })

  it('adds the down payment and fees to the rents and derives the allowance', () => {
    const p = leasePreview(form({ lease_monthly_rent: 300, lease_duration_months: 36, lease_down_payment: 2000, lease_fees: 100, lease_end_fees_estimate: 400, lease_km_allowance_per_year: 15000 }))!
    expect(p.total).toBe(300 * 36 + 2000 + 100 + 400)
    expect(p.perMonth).toBeCloseTo(p.total / 36)
    expect(p.totalKm).toBe(45000)
  })
})

describe('ownershipSummary', () => {
  it('describes a purchase and a lease, and nothing without a contract', () => {
    expect(ownershipSummary(null, 'EUR')).toBeNull()
    expect(ownershipSummary({ acquisition_type: 'LOAN', purchase_price: 45000 }, 'EUR')).toContain('Achat à crédit')
    expect(ownershipSummary({ acquisition_type: 'CASH', purchase_price: 45000 }, 'EUR')).toContain('Achat comptant')
    expect(ownershipSummary({ acquisition_type: 'LOA', lease_monthly_rent: 389, lease_duration_months: 36 }, 'EUR')).toBe(`LOA • ${formatAmount(389, 'EUR', 0)}/mois sur 36 mois`)
    expect(ownershipSummary({ acquisition_type: 'CASH', purchase_price: 45000 }, 'USD')).toContain(formatAmount(45000, 'USD', 0))
  })
})

describe('ownershipStepError', () => {
  it('needs a start date on step 1', () => {
    expect(ownershipStepError(form({ start_date: '' }), 1)).toContain('date de début')
    expect(ownershipStepError(form({ acquisition_type: '' }), 1)).toContain("mode d'acquisition")
    expect(ownershipStepError(form(), 1)).toBeNull()
  })

  it('needs a purchase price for a purchase', () => {
    expect(ownershipStepError(form({ acquisition_type: 'CASH', purchase_price: null }), 2)).toContain("prix d'achat")
    expect(ownershipStepError(form({ acquisition_type: 'CASH', purchase_price: 0 }), 2)).toContain("prix d'achat")
    expect(ownershipStepError(form({ acquisition_type: 'CASH', purchase_price: 30000 }), 2)).toBeNull()
  })

  it('needs an amount and a duration for a loan', () => {
    const base = { acquisition_type: 'LOAN', purchase_price: 30000 }
    expect(ownershipStepError(form(base), 2)).toContain('montant emprunté')
    expect(ownershipStepError(form({ ...base, loan_amount: 20000 }), 2)).toContain('durée du crédit')
    expect(ownershipStepError(form({ ...base, loan_amount: 20000, loan_duration_months: 48 }), 2)).toBeNull()
  })

  it('needs a rent and a duration for a lease, and accepts a zero rent', () => {
    expect(ownershipStepError(form({ acquisition_type: 'LOA' }), 2)).toContain('loyer mensuel')
    expect(ownershipStepError(form({ acquisition_type: 'LLD', lease_monthly_rent: 0 }), 2)).toContain('durée de la location')
    expect(ownershipStepError(form({ acquisition_type: 'LLD', lease_monthly_rent: 0, lease_duration_months: 24 }), 2)).toBeNull()
    expect(ownershipStepError(form({ acquisition_type: 'LOA', lease_monthly_rent: -5, lease_duration_months: 24 }), 2)).toContain('loyer mensuel')
  })

  it('has nothing to check on the last step', () => {
    expect(ownershipStepError(form({ acquisition_type: 'CASH' }), 3)).toBeNull()
  })
})

describe('powertrain capabilities', () => {
  it('maps each powertrain to what it records', () => {
    expect([canCharge('EV'), canRefuel('EV'), canLinkTeslaMate('EV')]).toEqual([true, false, true])
    expect([canCharge('ICE'), canRefuel('ICE'), canLinkTeslaMate('ICE')]).toEqual([false, true, false])
    expect([canCharge(undefined), canRefuel(undefined)]).toEqual([true, false])
    expect([canCharge('PHEV'), canRefuel('PHEV'), canLinkTeslaMate('PHEV')]).toEqual([true, true, true])
    expect([canCharge('REEV'), canRefuel('REEV')]).toEqual([true, true])
  })
})

describe('default driver', () => {
  const owner = { id: 'o', name: 'Rémy', is_default: true }
  const guest = { id: 'g', name: 'Léa', is_default: false }

  it('picks the chosen default driver', () => {
    expect(defaultDriver([owner, guest], 'g')).toBe(guest)
  })

  it('falls back to the person the server flags as default', () => {
    expect(defaultDriver([guest, owner], null)).toBe(owner)
    expect(defaultDriver([guest, owner], 'zzz')).toBe(owner)
  })

  it('has no default driver without people', () => {
    expect(defaultDriver([guest], null)).toBeUndefined()
    expect(defaultDriver([], 'o')).toBeUndefined()
  })
})

describe('hasEnergyEstimate', () => {
  it('accepts a free supply: a price of 0 is set, not missing', () => {
    expect(hasEnergyEstimate({ estimated_kwh_100km: 16, estimated_price_per_kwh: 0 })).toBe(true)
    expect(hasEnergyEstimate({ estimated_kwh_100km: 16, estimated_price_per_kwh: 0.22 })).toBe(true)
  })
  it('needs a consumption and a price', () => {
    expect(hasEnergyEstimate({ estimated_kwh_100km: 16, estimated_price_per_kwh: null })).toBe(false)
    expect(hasEnergyEstimate({ estimated_kwh_100km: null, estimated_price_per_kwh: 0.2 })).toBe(false)
    expect(hasEnergyEstimate({ estimated_kwh_100km: 0, estimated_price_per_kwh: 0.2 })).toBe(false)
    expect(hasEnergyEstimate(null)).toBe(false)
  })
})

describe('TeslaMate connection', () => {
  const connected = vehicle({
    id: 'v1', name: 'M3', powertrain: 'EV', version: 4, currency: 'EUR', tariff_plan_id: 'p1', estimated_kwh_100km: 15,
    teslamate_api_url: 'http://tm:8080', teslamate_url: 'http://tm:4000', teslamate_car_id: 2, teslamate_auth_type: 'BASIC', teslamate_basic_user: 'me',
  })

  it('reads the connection of a vehicle, proposing the next free car id when it has none', () => {
    const c = connectionFormFrom(connected)
    expect(c).toMatchObject({ teslamate_api_url: 'http://tm:8080', teslamate_car_id: 2, teslamate_basic_user: 'me', teslamate_api_key: '' })
    expect(Object.keys(c)).not.toContain('name')

    const blank = connectionFormFrom(vehicle({ id: 'v2', name: 'Y', powertrain: 'EV' }), [connected, { id: 'v2', teslamate_car_id: 9 }])
    expect(blank.teslamate_car_id).toBe(3)
    expect(connectionFormFrom(vehicle({ id: 'v2', name: 'Y' })).teslamate_car_id).toBe(1)
  })

  it('lists the other connected vehicles', () => {
    const list = [connected, { id: 'v2', teslamate_api_url: '' }, { id: 'v3', teslamate_api_url: 'http://x' }]
    expect(connectedVehiclesExcept(list, 'v3').map((v) => v.id)).toEqual(['v1'])
    expect(connectedVehiclesExcept(list).map((v) => v.id)).toEqual(['v1', 'v3'])
    expect(connectedVehiclesExcept(undefined)).toEqual([])
  })

  it('copies the settings of another vehicle without its secrets', () => {
    expect(copiedConnection(connected)).toEqual({
      teslamate_api_url: 'http://tm:8080', teslamate_grafana_url: '', teslamate_url: 'http://tm:4000', teslamate_auth_type: 'BASIC', teslamate_basic_user: 'me',
    })
    expect(copiedConnection(vehicle({})).teslamate_auth_type).toBe('NONE')
  })

  it('saves a connection with the rest of the vehicle untouched and its version', () => {
    const p = connectionPayload({ ...connected, teslamate_api_url: '' }, { ...connectionFormFrom(connected), teslamate_api_key: 'secret' })
    expect(p).toMatchObject({ name: 'M3', tariff_plan_id: 'p1', estimated_kwh_100km: 15, teslamate_api_url: 'http://tm:8080', teslamate_api_key: 'secret', teslamate_car_id: 2, expected_version: 4 })
  })

  it('saves the tariff settings with the rest of the vehicle untouched and its version', () => {
    const p = tariffSettingsPayload(connected, { tariff_plan_id: null, is_home_charger_default: true })
    expect(p).toMatchObject({ name: 'M3', tariff_plan_id: null, is_home_charger_default: true, estimated_kwh_100km: 15, teslamate_api_url: connected.teslamate_api_url, expected_version: 4 })
    expect(tariffSettingsPayload(connected, { is_home_charger_default: true }).tariff_plan_id).toBe('p1')
  })

  it('disconnects by sending no connection field', () => {
    const p = connectionPayload(connected, null)
    expect(p).toMatchObject({ teslamate_api_url: '', teslamate_url: '', teslamate_car_id: null, teslamate_basic_user: '', teslamate_api_key: '', expected_version: 4 })
    expect(p.tariff_plan_id).toBe('p1')
  })

  it('sends a vehicle without a URL as tracked by hand, and a car id of 0 as none', () => {
    expect(vehicleSavePayload({ ...vehicleFormFrom(connected), teslamate_api_url: '' })).toMatchObject({ teslamate_car_id: null, teslamate_url: '' })
    expect(vehicleSavePayload({ ...vehicleFormFrom(connected), teslamate_car_id: 0 }).teslamate_car_id).toBeNull()
    expect(vehicleSavePayload(vehicleFormFrom(connected)).teslamate_car_id).toBe(2)
  })

  it('drops the electric settings of a vehicle that cannot plug in', () => {
    const p = vehicleSavePayload({ ...vehicleFormFrom({ ...connected, powertrain: 'ICE', is_home_charger_default: true }) })
    expect(p).toMatchObject({ tariff_plan_id: null, is_home_charger_default: false, estimated_kwh_100km: null, teslamate_api_url: '' })
  })
})

describe('otherDriverName', () => {
  it('ne nomme que le conducteur qui n\'est pas celui par défaut', () => {
    expect(otherDriverName({ driver_id: 'lea', driver_name: 'Léa' }, 'me')).toBe('Léa')
    expect(otherDriverName({ driver_id: 'me', driver_name: 'Camille' }, 'me')).toBeNull()
    expect(otherDriverName({ driver_id: null, driver_name: null }, 'me')).toBeNull()
    expect(otherDriverName({ driver_id: 'lea' }, 'me')).toBeNull()
    expect(otherDriverName({ driver_id: 'lea', driver_name: 'Léa' }, null)).toBe('Léa')
  })
})
