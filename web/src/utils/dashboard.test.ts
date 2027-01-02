import { afterEach, describe, expect, it } from 'vitest'
import { setReportingTimezone } from '@/utils/reportingTime'
import { formatAmount } from '@/currency'
import {
  buildLeaseSummary,
  buildMonthBreakdown,
  computeMonthFixedVariable,
  currentMonthStats,
  rollingWindowStats,
  monthlyCostSeries,
  plottedCostPerKm,
  formatMonthName,
  nextDueReminder,
  reminderProgress,
  sortRemindersByUrgency,
  groupRemindersByDue,
} from './dashboard'

describe('formatMonthName', () => {
  it('capitalizes the French month name', () => {
    expect(formatMonthName('2026-05')).toBe('Mai 2026')
    expect(formatMonthName('2025-12')).toBe('Décembre 2025')
  })

  it('returns blanks and malformed input as they are', () => {
    expect(formatMonthName('')).toBe('')
    expect(formatMonthName('2026')).toBe('2026')
  })
})

describe('currentMonthStats', () => {
  const list = [
    { month: '2026-04', distance_km: 800, cost_per_km: 0.3, total: 300 },
    { month: '2026-05', distance_km: 900, cost_per_km: 0.4, total: 400 },
  ]

  it('picks the current month with the previous distance', () => {
    const s = currentMonthStats(list, new Date('2026-05-15T10:00:00Z'))!
    expect(s.month).toBe('2026-05')
    expect(s.prevDistance).toBe(800)
    expect(s.total).toBe(400)
    expect(s.raw).toBe(list[1])
  })

  it('separates the instalments still due from what was spent so far', () => {
    const s = currentMonthStats([{ month: '2026-05', distance_km: 100, total: 700, scheduled: 450 }], new Date('2026-05-15T10:00:00Z'))!
    expect(s.scheduled).toBe(450)
    expect(s.total - s.scheduled).toBe(250)
    expect(currentMonthStats(list, new Date('2026-05-15T10:00:00Z'))!.scheduled).toBe(0)
  })

  it('falls back to the latest month when the current one has no row', () => {
    expect(currentMonthStats(list, new Date('2026-09-01T10:00:00Z'))!.month).toBe('2026-05')
  })

  it('has no previous distance for the first month and nothing without data', () => {
    expect(currentMonthStats(list, new Date('2026-04-10T10:00:00Z'))!.prevDistance).toBeNull()
    expect(currentMonthStats([], new Date())).toBeNull()
    expect(currentMonthStats(undefined, new Date())).toBeNull()
  })
})

describe('buildLeaseSummary', () => {
  const lease = {
    acquisition_type: 'LOA',
    contract_start_date: '2025-03-01T00:00:00Z',
    contract_end_date: '2028-03-01T00:00:00Z',
    contract_duration_months: 36,
    lease_km_driven: 14500,
    lease_km_allowance_to_date: 12500,
    lease_km_allowance_total: 45000,
    lease_km_allowance_per_year: 15000,
    lease_monthly_rent: 389,
  }
  const now = new Date('2026-06-15T10:00:00Z')

  it('applies to LOA and LLD contracts with a duration only', () => {
    expect(buildLeaseSummary(null, now)).toBeNull()
    expect(buildLeaseSummary({ acquisition_type: 'CASH' }, now)).toBeNull()
    expect(buildLeaseSummary({ acquisition_type: 'LOA' }, now)).toBeNull()
    expect(buildLeaseSummary(lease, now)).not.toBeNull()
    expect(buildLeaseSummary({ ...lease, acquisition_type: 'LLD' }, now)).not.toBeNull()
  })

  it('tracks progress through the contract', () => {
    const s = buildLeaseSummary(lease, now)!
    expect(s.totalMonths).toBe(36)
    expect(s.elapsedMonths).toBeGreaterThan(14)
    expect(s.elapsedMonths).toBeLessThan(17)
    expect(s.remainingMonths).toBeGreaterThan(19)
    expect(s.durationProgressPct).toBeGreaterThan(40)
    expect(s.durationProgressPct).toBeLessThan(50)
    expect(s.isEnded).toBe(false)
    expect(s.status.label).toBe('En cours')
    expect(s.status.tone).toBe('neutral')
  })

  it('compares mileage with the allowance to date', () => {
    const s = buildLeaseSummary(lease, now)!
    expect(s.hasMileageAllowance).toBe(true)
    expect(s.kmDiff).toBe(2000)
    expect(s.mileageProgressPct).toBe(32)
    expect(s.mileageColor).toContain('danger')
    expect(s.contractualPaceKmMonth).toBe(1250)
  })

  it('warns when the mileage is close to the allowance but not over it', () => {
    const s = buildLeaseSummary({ ...lease, lease_km_driven: 12000 }, now)!
    expect(s.mileageColor).toContain('warning')
    expect(buildLeaseSummary({ ...lease, lease_km_driven: 9000 }, now)!.mileageColor).toContain('success')
  })

  it('flags an ended contract, an approaching end, an unstarted contract and an exercised option', () => {
    expect(buildLeaseSummary(lease, new Date('2029-01-01T00:00:00Z'))!.status.label).toBe('Terminé')
    expect(buildLeaseSummary(lease, new Date('2029-01-01T00:00:00Z'))!.status.tone).toBe('neutral')
    expect(buildLeaseSummary(lease, new Date('2028-01-15T00:00:00Z'))!.status.label).toBe('Échéance proche')
    expect(buildLeaseSummary(lease, new Date('2028-01-15T00:00:00Z'))!.status.tone).toBe('attention')
    const early = buildLeaseSummary(lease, new Date('2025-01-01T00:00:00Z'))!
    expect(early.isNotStarted).toBe(true)
    expect(early.durationProgressPct).toBe(0)
    expect(buildLeaseSummary({ ...lease, option_exercised_date: '2026-05-01' }, now)!.status.label).toBe("Option d'achat levée")
    expect(buildLeaseSummary({ ...lease, option_exercised_date: '2026-05-01' }, now)!.status.tone).toBe('info')
  })

  it('derives the end date from the duration when none is set', () => {
    const s = buildLeaseSummary({ ...lease, contract_end_date: null }, now)!
    expect(s.endDate!.getFullYear()).toBe(2028)
  })
})

describe('currentMonthStats without a known cost per km', () => {
  it('passes the unknown figure through instead of turning it into zero', () => {
    const s = currentMonthStats([{ month: '2026-05', distance_km: 800, cost_per_km: null, total: 0 }], new Date('2026-05-15T10:00:00Z'))!
    expect(s.cost_per_km).toBeNull()
  })
})

describe('buildMonthBreakdown', () => {
  const month = {
    month: '2026-03', distance_km: 1000, tracked_distance_km: 900, smoothed_km: 100, cost_per_km: 0.5,
    energy: 50, smoothed_energy: 5, tolls: 10, tires: 400, tires_amortized: 20, maintenance: 0, maintenance_amortized: 15,
    insurance: 60, financing: 300, financing_amortized: 310, other: 5, total: 825,
  }

  it('totals the smoothed cost in the economic view and what was paid in the cash view', () => {
    const eco = buildMonthBreakdown(month, 'economic')
    expect(eco.economicTotal).toBe(50 + 10 + 20 + 15 + 60 + 310 + 5)
    expect(eco.cashTotal).toBe(825)
    expect(eco.activeTotal).toBe(eco.economicTotal)
    const cash = buildMonthBreakdown(month, 'cash')
    expect(cash.activeTotal).toBe(825)
    expect(cash.items.find((i) => i.key === 'tires')!.displayAmount).toBe(400)
    expect(eco.items.find((i) => i.key === 'tires')!.displayAmount).toBe(20)
  })

  it('gives each item its share and cost per km', () => {
    const eco = buildMonthBreakdown(month, 'economic')
    const energy = eco.items.find((i) => i.key === 'energy')!
    expect(energy.costPerKm).toBeCloseTo(0.05)
    expect(energy.sharePct).toBeCloseTo((50 / eco.economicTotal) * 100)
    expect(eco.items.reduce((s, i) => s + i.sharePct, 0)).toBeCloseTo(100)
  })

  it('subtracts what the passengers paid in the net figures and leaves the costs gross', () => {
    const eco = buildMonthBreakdown({ ...month, carpool_revenue: 100 }, 'economic')
    expect(eco.carpoolRevenue).toBe(100)
    expect(eco.netTotal).toBe(eco.economicTotal - 100)
    // The share bar and the shares are of what was spent: the credit is not an item
    expect(eco.items.some((i) => i.displayAmount < 0)).toBe(false)
    expect(eco.items.reduce((s, i) => s + i.sharePct, 0)).toBeCloseTo(100)
    expect(buildMonthBreakdown({ ...month, carpool_revenue: 100 }, 'cash').netTotal).toBe(725)
  })

  it('adds the depreciation to the real cost only, as a cost of its own', () => {
    const owned = { ...month, depreciation: 130, depreciation_known: true }
    const eco = buildMonthBreakdown(owned, 'economic')
    expect(eco.economicTotal).toBe(600)
    expect(eco.items.find((i) => i.key === 'depreciation')!.displayAmount).toBe(130)
    expect(eco.items.reduce((sum, i) => sum + i.sharePct, 0)).toBeCloseTo(100)
    expect(eco.fixedVar.fixedAmount).toBe(375 + 130)
    expect(eco.depreciationKnown).toBe(true)
    const cash = buildMonthBreakdown(owned, 'cash')
    expect(cash.activeTotal).toBe(825)
    expect(cash.items.some((i) => i.key === 'depreciation')).toBe(false)
    expect(cash.fixedVar.totalAmount).toBe(825)
    // The cost per km is the real one, whatever the view
    expect(cash.economicNetPerKm).toBeCloseTo(0.6, 6)
    expect(buildMonthBreakdown(month, 'economic').depreciationKnown).toBe(false)
  })

  it('leaves the cost per km unknown for a distance with nothing but the depreciation', () => {
    const b = buildMonthBreakdown({ month: '2026-01', distance_km: 500, depreciation: 200, depreciation_known: true }, 'economic')
    expect(b.economicTotal).toBe(200)
    expect(b.economicPerKm).toBeNull()
    expect(b.economicNetPerKm).toBeNull()
  })

  it('reads the economic cost per km net of the carpools, whatever the mode', () => {
    expect(buildMonthBreakdown(month, 'cash').economicNetPerKm).toBeCloseTo(0.47, 6)
    expect(buildMonthBreakdown({ ...month, carpool_revenue: 100 }, 'cash').economicNetPerKm).toBeCloseTo(0.37, 6)
    expect(buildMonthBreakdown({ ...month, distance_km: 0 }, 'economic').economicNetPerKm).toBeNull()
    expect(buildMonthBreakdown({ ...month, carpool_revenue: 470 }, 'economic').economicNetPerKm).toBe(0)
    expect(buildMonthBreakdown({ ...month, carpool_revenue: 600 }, 'economic').economicNetPerKm).toBeCloseTo(-0.13, 6)
  })

  it('explains estimates, cash outlays and smoothing in the item notes', () => {
    const eco = buildMonthBreakdown(month, 'economic', 'EUR')
    expect(eco.items.find((i) => i.key === 'energy')!.note).toContain(`${formatAmount(5, 'EUR')} estimés`)
    expect(eco.items.find((i) => i.key === 'tires')!.note).toContain(`${formatAmount(400, 'EUR')} décaissés`)
    expect(eco.items.find((i) => i.key === 'financing')!.note).toContain(`Lissé : ${formatAmount(310, 'EUR')}`)
    expect(eco.items.find((i) => i.key === 'tolls')!.note).toBeNull()
  })

  it('writes the notes in the vehicle currency', () => {
    const usd = buildMonthBreakdown(month, 'economic', 'USD')
    expect(usd.items.find((i) => i.key === 'energy')!.note).toContain(formatAmount(5, 'USD'))
    expect(usd.items.find((i) => i.key === 'energy')!.note).not.toContain('€')
  })

  it('has an unknown cost per km and zero shares without distance or spending', () => {
    const empty = buildMonthBreakdown({ month: '2026-01' }, 'economic')
    expect(empty.economicTotal).toBe(0)
    expect(empty.economicPerKm).toBeNull()
    expect(empty.items.every((i) => i.sharePct === 0 && i.costPerKm === 0)).toBe(true)
    expect(empty.fixedVar.totalAmount).toBe(0)
    expect(empty.fixedVar.fixedPct).toBe(0)
    expect(empty.fixedVar.variablePct).toBe(0)
  })

  it('computes fixed vs variable ratio on the monthly breakdown', () => {
    const eco = buildMonthBreakdown(month, 'economic')
    expect(eco.fixedVar.variableAmount).toBe(95)
    expect(eco.fixedVar.fixedAmount).toBe(375)
    expect(eco.fixedVar.totalAmount).toBe(470)
    expect(eco.fixedVar.fixedPct).toBe(80)
    expect(eco.fixedVar.variablePct).toBe(20)

    const cash = buildMonthBreakdown(month, 'cash')
    expect(cash.fixedVar.variableAmount).toBe(460)
    expect(cash.fixedVar.fixedAmount).toBe(365)
    expect(cash.fixedVar.totalAmount).toBe(825)
    expect(cash.fixedVar.fixedPct).toBe(44)
    expect(cash.fixedVar.variablePct).toBe(56)
  })
})

describe('computeMonthFixedVariable', () => {
  it('returns zeroes for empty or null month', () => {
    const res = computeMonthFixedVariable(null)
    expect(res).toEqual({ fixedAmount: 0, variableAmount: 0, totalAmount: 0, fixedPct: 0, variablePct: 0 })
    expect(computeMonthFixedVariable({})).toEqual({ fixedAmount: 0, variableAmount: 0, totalAmount: 0, fixedPct: 0, variablePct: 0 })
  })

  it('splits variable and fixed costs in economic mode', () => {
    const m = {
      energy: 80,
      tolls: 20,
      tires_amortized: 30,
      maintenance_amortized: 20,
      insurance: 50,
      financing_amortized: 200,
      other: 0,
    }
    const res = computeMonthFixedVariable(m, 'economic')
    expect(res.variableAmount).toBe(150)
    expect(res.fixedAmount).toBe(250)
    expect(res.totalAmount).toBe(400)
    expect(res.fixedPct).toBe(63) // 250 / 400 = 62.5 -> 63
    expect(res.variablePct).toBe(37) // 100 - 63 = 37
  })

  it('splits variable and fixed costs in cash mode', () => {
    const m = {
      energy: 80,
      tolls: 20,
      tires: 0,
      maintenance: 0,
      insurance: 50,
      financing: 200,
      other: 10,
    }
    const res = computeMonthFixedVariable(m, 'cash')
    expect(res.variableAmount).toBe(100)
    expect(res.fixedAmount).toBe(260)
    expect(res.totalAmount).toBe(360)
    expect(res.fixedPct + res.variablePct).toBe(100)
  })
})

describe('reminderProgress / nextDueReminder', () => {
  const base = { status: 'OK', interval_km: 10000, interval_months: 12, remaining_km: 8000, remaining_days: 300 }

  it('takes the closer of the mileage and calendar due points', () => {
    expect(reminderProgress({ ...base, remaining_km: 2000, remaining_days: 300 })).toBeCloseTo(0.8)
    expect(reminderProgress({ ...base, remaining_km: 8000, remaining_days: 30 })).toBeCloseTo(1 - 30 / (12 * 30.4375))
  })

  it('works with a single criterion and clamps to 0..1', () => {
    expect(reminderProgress({ status: 'OK', interval_km: 10000, remaining_km: 4000 })).toBeCloseTo(0.6)
    expect(reminderProgress({ status: 'OK', interval_km: 10000, remaining_km: 20000 })).toBe(0)
    expect(reminderProgress({ status: 'DUE_SOON', interval_km: 10000, remaining_km: -5 })).toBe(1)
  })

  it('measures a fixed date over the year leading to it, ignoring any months interval', () => {
    expect(reminderProgress({ status: 'OK', scheduled_date: '2026-11-01', remaining_days: 365.25 })).toBe(0)
    expect(reminderProgress({ status: 'OK', scheduled_date: '2026-11-01', remaining_days: 30 })).toBeCloseTo(1 - 30 / 365.25)
    expect(reminderProgress({ status: 'DUE_SOON', scheduled_date: '2026-11-01', remaining_days: 0 })).toBe(1)
  })

  it('has no progress without a schedule', () => {
    expect(reminderProgress({ status: 'OK' })).toBeNull()
    expect(reminderProgress({ status: 'OK', interval_km: 0, remaining_km: 5 })).toBeNull()
  })

  it('picks the reminder closest to its due point and skips overdue and unscheduled ones', () => {
    const list = [
      { title: 'late', ...base, status: 'OVERDUE', remaining_km: -10 },
      { title: 'none', status: 'OK' },
      { title: 'far', ...base, remaining_km: 9000 },
      { title: 'near', ...base, status: 'DUE_SOON', remaining_km: 500 },
    ]
    expect(nextDueReminder(list)!.reminder.title).toBe('near')
  })

  it('returns null when nothing qualifies', () => {
    expect(nextDueReminder([{ ...base, status: 'OVERDUE' }, { status: 'OK' }])).toBeNull()
    expect(nextDueReminder([])).toBeNull()
  })
})

describe('sortRemindersByUrgency', () => {
  const sched = { interval_km: 10000, interval_months: 12, remaining_days: 300 }

  it('puts overdue first, then due soon, then up to date, without mutating the input', () => {
    const list = [
      { title: 'ok', status: 'OK', ...sched, remaining_km: 9000 },
      { title: 'soon', status: 'DUE_SOON', ...sched, remaining_km: 500 },
      { title: 'late', status: 'OVERDUE', ...sched, remaining_km: -50 },
    ]
    expect(sortRemindersByUrgency(list).map((r) => r.title)).toEqual(['late', 'soon', 'ok'])
    expect(list[0].title).toBe('ok')
  })

  it('orders a status by progress and sends unscheduled reminders last', () => {
    const list = [
      { title: 'none', status: 'OK' },
      { title: 'far', status: 'OK', ...sched, remaining_km: 9000 },
      { title: 'near', status: 'OK', ...sched, remaining_km: 3000 },
    ]
    expect(sortRemindersByUrgency(list).map((r) => r.title)).toEqual(['near', 'far', 'none'])
  })
})

describe('groupRemindersByDue', () => {
  const base = { interval_km: 10000, interval_months: null, scheduled_date: null, remaining_km: null, due_date: null }
  it('splits by closeness, orders by due date and drops empty groups', () => {
    const groups = groupRemindersByDue([
      { id: 1, status: 'OK', ...base, due_date: '2027-03-01' },
      { id: 2, status: 'OK', ...base, due_date: '2026-12-01' },
      { id: 3, status: 'OVERDUE', ...base, due_date: '2026-09-01' },
      { id: 4, status: 'OK', ...base, interval_km: 0 },
      { id: 5, status: 'OK', ...base, due_date: null, remaining_km: 500 },
    ])
    expect(groups.map((g) => g.key)).toEqual(['overdue', 'later', 'unscheduled'])
    expect(groups[1].items.map((r) => r.id)).toEqual([2, 1, 5])
  })
})

describe('currentMonthStats with the month named by the server', () => {
  afterEach(() => setReportingTimezone(null))

  const list = [
    { month: '2026-09', distance_km: 300, total: 100 },
    { month: '2026-10', distance_km: 50, total: 20 },
  ]

  it('prefers the reporting-timezone month to the clock of the browser', () => {
    // 23:30 UTC on 30 September is already October in a timezone ahead of UTC.
    const s = currentMonthStats(list, new Date('2026-09-30T23:30:00Z'), '2026-10')!
    expect(s.month).toBe('2026-10')
    expect(s.prevDistance).toBe(300)
  })

  it('falls back to the clock, in the reporting timezone, when the server did not name it', () => {
    setReportingTimezone('UTC')
    expect(currentMonthStats(list, new Date('2026-09-30T23:30:00Z'))!.month).toBe('2026-09')
  })
})

describe('rollingWindowStats', () => {
  const month = (m: string, total: number, extra: Record<string, number> = {}) => ({
    month: m,
    distance_km: 1000,
    total,
    energy: total,
    ...extra,
  })

  it('sums the last twelve months and reconciles with the bars over the same window', () => {
    const list = Array.from({ length: 15 }, (_, i) => month(`2026-${String(i + 1).padStart(2, '0')}`, 100 + i))
    const w = rollingWindowStats(list)!
    expect(w.months).toBe(12)
    expect(w.fromMonth).toBe('2026-04')
    expect(w.toMonth).toBe('2026-15')
    const bars = list.slice(-12).reduce((sum, m) => sum + m.total, 0)
    expect(w.cash).toBe(bars)
    expect(w.distanceKm).toBe(12000)
  })

  it('reads the real window when the history is shorter', () => {
    const w = rollingWindowStats([month('2026-08', 200), month('2026-09', 300)])!
    expect(w.months).toBe(2)
    expect(w.cash).toBe(500)
  })

  it('uses the spread cost for the economic figure and the estimate for the named part', () => {
    const w = rollingWindowStats([
      { month: '2026-09', distance_km: 500, total: 1200, tires: 800, tires_amortized: 100, energy: 400, smoothed_energy: 150 },
    ])!
    expect(w.cash).toBe(1200)
    expect(w.economic).toBe(500)
    expect(w.estimatedEnergy).toBe(150)
    expect(w.economicPerKm).toBe(1)
  })

  it('sums the energy of the window, estimate included, and its cost per distance', () => {
    const w = rollingWindowStats([
      { month: '2026-08', distance_km: 400, total: 100, energy: 60 },
      { month: '2026-09', distance_km: 600, total: 200, energy: 140, smoothed_energy: 40 },
    ])!
    expect(w.energy).toBe(200)
    expect(w.energyPerKm).toBe(0.2)
  })

  it('leaves the energy cost per distance unknown without energy or distance', () => {
    expect(rollingWindowStats([{ month: '2026-09', distance_km: 100, total: 50 }])!.energyPerKm).toBeNull()
    expect(rollingWindowStats([{ month: '2026-09', distance_km: 0, total: 50, energy: 50 }])!.energyPerKm).toBeNull()
  })

  it('leaves the cost per distance unknown without distance or without cost', () => {
    expect(rollingWindowStats([{ month: '2026-09', distance_km: 0, total: 100, energy: 100 }])!.economicPerKm).toBeNull()
    expect(rollingWindowStats([{ month: '2026-09', distance_km: 100, total: 0 }])!.economicPerKm).toBeNull()
    expect(rollingWindowStats([])).toBeNull()
    expect(rollingWindowStats(undefined)).toBeNull()
  })

  it('tracks economicNet after carpool revenue', () => {
    const w = rollingWindowStats([{ month: '2026-09', distance_km: 500, energy: 200, carpool_revenue: 50 }])!
    expect(w.economic).toBe(200)
    expect(w.economicNet).toBe(150)
    expect(w.economicNetPerKm).toBeCloseTo(0.3, 6)
  })
})

describe('plottedCostPerKm', () => {
  it('does not plot a month under 50 km', () => {
    expect(plottedCostPerKm({ distance_km: 25, real_cost_per_km_net: 0.81 })).toBeNull()
    expect(plottedCostPerKm({ distance_km: 50, real_cost_per_km_net: 0.2 })).toBe(0.2)
  })

  it('leaves an unknown cost as a gap', () => {
    expect(plottedCostPerKm({ distance_km: 400, real_cost_per_km_net: null })).toBeNull()
    expect(plottedCostPerKm({ distance_km: undefined, real_cost_per_km_net: 0.3 })).toBeNull()
  })

  it('does not go under zero when the passengers paid more than the month cost', () => {
    expect(plottedCostPerKm({ distance_km: 1000, real_cost_per_km_net: -0.1 })).toBe(0)
  })
})

describe('monthlyCostSeries', () => {
  const months = [
    { month: '2026-08', distance_km: 500, total: 1200, tires: 800, tires_amortized: 100, energy: 400 },
    { month: '2026-09', distance_km: 300, total: 90, energy: 90 },
  ]

  it('stacks the spread cost in the economic view', () => {
    const { series, totals } = monthlyCostSeries(months, 'economic')
    expect(series.find((s) => s.key === 'tires')!.data).toEqual([100, 0])
    expect(totals).toEqual([500, 90])
  })

  it('stacks what was paid in the cash view', () => {
    const { series, totals } = monthlyCostSeries(months, 'cash')
    expect(series.find((s) => s.key === 'tires')!.data).toEqual([800, 0])
    expect(totals).toEqual([1200, 90])
  })

  it('gives the net of carpooling only for a month with revenue, in the view in use', () => {
    const withRevenue = [
      { month: '2026-08', distance_km: 500, total: 1200, tires: 800, tires_amortized: 100, energy: 400, carpool_revenue: 50, real_cost_per_km_net: 0.9 },
      { month: '2026-09', distance_km: 300, total: 90, energy: 90 },
    ]
    const cash = monthlyCostSeries(withRevenue, 'cash')
    expect(cash.nets).toEqual([1150, null])
    // The cost per km is the real one, not the cash over the distance
    expect(cash.perKm).toEqual([0.9, null])
    // The economic total is spread (500), so the net is too: the cash figure is not reused
    expect(monthlyCostSeries(withRevenue, 'economic').nets).toEqual([450, null])
    // The bars themselves stay gross
    expect(cash.totals).toEqual([1200, 90])
  })

  it('folds the tolls and the other costs into one series and leaves out a group with nothing in it', () => {
    const { series, totals } = monthlyCostSeries([{ month: '2026-08', distance_km: 500, total: 130, energy: 100, tolls: 20, other: 10 }], 'cash')
    expect(series.map((s) => s.key)).toEqual(['energy', 'other'])
    expect(series.find((s) => s.key === 'other')!.data).toEqual([30])
    expect(totals).toEqual([130])
  })

  it('is empty without months', () => {
    expect(monthlyCostSeries([], 'cash')).toEqual({ series: [], totals: [], nets: [], perKm: [] })
  })
})

