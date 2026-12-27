import { describe, expect, it } from 'vitest'
import {
  OUTSIDE_COLOR,
  UNCLASSIFIED_COLOR,
  placeShares,
  estimatedSeries,
  groupColors,
  groupLabel,
  monthlyDatasets,
  monthlyPrices,
  savingsView,
  totalsWithEstimate,
  unclassifiedShare,
  type HomeSavings,
  type PlaceStats,
  type PlaceStatsGroup,
} from './chargingInsights'

const group = (over: Partial<PlaceStatsGroup>): PlaceStatsGroup => ({
  key: 'home', name: 'Home', category: 'HOME', sessions: 2, kwh_added: 100, cost: 20, priced_kwh: 100, price_per_kwh: 0.2,
  free_sessions: 0, unknown_sessions: 0, unknown_kwh: 0, ...over,
})

const stats = (groups: PlaceStatsGroup[]): PlaceStats => ({
  months: 12,
  summary: { sessions: 4, kwh_added: 150, cost: 30, priced_kwh: 150, price_per_kwh: 0.2, free_sessions: 0, unknown_sessions: 0, unknown_kwh: 0, zero_kwh_sessions: 0 },
  groups,
  series: [
    { month: '2026-02', kwh_added: 100, cost: 20, priced_kwh: 100, price_per_kwh: 0.2, groups: [{ key: 'home', kwh_added: 100, cost: 20, priced_kwh: 100 }] },
    { month: '2026-03', kwh_added: 50, cost: 10, priced_kwh: 0, price_per_kwh: null, groups: [{ key: '', kwh_added: 50, cost: 10, priced_kwh: 0 }] },
  ],
  home_savings: { home_price_per_kwh: 0.2, home_priced_kwh: 100, away_sessions: 0, away_priced_kwh: 0, away_cost: 0, hypothetical_cost: 0, savings: 0, unclassified_kwh: 50 },
})

describe('groupColors', () => {
  it('gives each place of a category its own shade and unclassified a neutral one', () => {
    const colors = groupColors([group({}), group({ key: 'home2', name: 'Parents' }), group({ key: '', name: undefined, category: undefined })])
    expect(colors.home).not.toBe(colors.home2)
    expect(colors['']).toBe(UNCLASSIFIED_COLOR)
  })

  it('gives the outside group its own colour, apart from the classified categories', () => {
    const colors = groupColors([group({}), group({ key: 'outside', name: undefined, category: 'OUTSIDE' })])
    expect(colors.outside).toBe(OUTSIDE_COLOR)
  })
})

describe('groupLabel', () => {
  it('names a place, and falls back on the unclassified wording', () => {
    expect(groupLabel(group({}), 'Unclassified')).toBe('Home')
    expect(groupLabel(group({ key: '' }), 'Unclassified')).toBe('Unclassified')
  })

  it('labels the derived outside group, even though it has no place name', () => {
    const outside = group({ key: 'outside', name: undefined, category: 'OUTSIDE' })
    expect(groupLabel(outside, 'Unclassified', 'Outside')).toBe('Outside')
    expect(groupLabel(outside, 'Unclassified')).toBe('Unclassified')
  })
})

describe('placeShares', () => {
  it('shares the energy between the places', () => {
    const groups = [group({}), group({ key: '', name: undefined, category: undefined, kwh_added: 50, cost: 90 })]
    expect(placeShares(groups, groupColors(groups), 'U').map((p) => [p.label, p.amount])).toEqual([['Home', 100], ['U', 50]])
  })
})

describe('monthlyDatasets and monthlyPrices', () => {
  const s = stats([group({}), group({ key: '', name: undefined, category: undefined, kwh_added: 50, cost: 10 })])
  it('aligns every group on the months, with zero where it did not charge', () => {
    const sets = monthlyDatasets(s, groupColors(s.groups), 'U', 'energy')
    expect(sets.find((d) => d.key === 'home')!.data).toEqual([100, 0])
    expect(sets.find((d) => d.key === '')!.data).toEqual([0, 50])
  })
  it('switches the same layout to the recorded cost', () => {
    const sets = monthlyDatasets(s, groupColors(s.groups), 'U', 'cost')
    expect(sets.find((d) => d.key === 'home')!.data).toEqual([20, 0])
    expect(sets.find((d) => d.key === '')!.data).toEqual([0, 10])
  })
  it('keeps a month without a known cost as a gap', () => {
    expect(monthlyPrices(s)).toEqual([0.2, null])
  })
})

describe('savingsView', () => {
  const base: HomeSavings = { home_price_per_kwh: 0.2, home_priced_kwh: 100, away_sessions: 3, away_priced_kwh: 50, away_cost: 30, hypothetical_cost: 10, savings: 20, unclassified_kwh: 5 }
  it('reports the saving and its basis', () => {
    expect(savingsView(base)).toMatchObject({ state: 'ok', amount: 20, better: true, awayKwh: 50, homePrice: 0.2 })
    // 20 saved on the 30 the away charges cost
    expect(savingsView(base)).toMatchObject({ pct: (20 / 30) * 100 })
  })
  it('reports a cheaper away charging as a negative saving', () => {
    expect(savingsView({ ...base, savings: -10 })).toMatchObject({ state: 'ok', amount: 10, better: false, pct: (10 / 30) * 100 })
    expect(savingsView({ ...base, away_cost: 0, savings: 0 })).toMatchObject({ state: 'ok', pct: null })
  })
  it('explains why there is no figure', () => {
    expect(savingsView({ ...base, reason: 'no_home', home_price_per_kwh: null })).toEqual({ state: 'none', reasonKey: 'expenses.chargingInsights.savings.noHome' })
    expect(savingsView({ ...base, reason: 'no_away' })).toEqual({ state: 'none', reasonKey: 'expenses.chargingInsights.savings.noAway' })
  })
})

describe('unclassifiedShare', () => {
  it('is the energy of the unclassified group over the total', () => {
    const s = stats([group({}), group({ key: '', kwh_added: 50 })])
    expect(unclassifiedShare(s)).toBeCloseTo(50 / 150)
  })
  it('is zero without energy or without an unclassified group', () => {
    expect(unclassifiedShare(stats([group({})]))).toBe(0)
  })
})

describe('estimated energy before tracking', () => {
  const withEstimate = (): PlaceStats => {
    const s = stats([group({})])
    s.summary.estimated_km = 400
    s.summary.estimated_kwh = 64
    s.summary.estimated_cost = 16
    s.series[0].estimated_kwh = 40
    s.series[0].estimated_cost = 10
    return s
  }

  it('adds the estimate to the recorded totals without altering them', () => {
    const s = withEstimate()
    expect(totalsWithEstimate(s.summary)).toEqual({ kwh: 214, cost: 30, estimatedKwh: 64, estimatedCost: 16, estimatedKm: 400 })
    expect(s.summary.kwh_added).toBe(150)
  })

  it('keeps the totals recorded when the backend reports no estimate', () => {
    expect(totalsWithEstimate(stats([]).summary)).toEqual({ kwh: 150, cost: 30, estimatedKwh: 0, estimatedCost: 0, estimatedKm: 0 })
  })

  it('leaves the cost unknown when no session has one, but a free charge costs zero', () => {
    const unknown = { ...stats([]).summary, cost: 0, priced_kwh: 0, price_per_kwh: null }
    expect(totalsWithEstimate(unknown).cost).toBeNull()
    expect(totalsWithEstimate({ ...unknown, estimated_cost: 16 })).toMatchObject({ cost: null, estimatedCost: 16 })
    expect(totalsWithEstimate({ ...unknown, priced_kwh: 40, price_per_kwh: 0, free_sessions: 2 }).cost).toBe(0)
  })

  it('gives one value per month, in kWh or cost, and nothing without an estimate', () => {
    const s = withEstimate()
    expect(estimatedSeries(s, 'energy')).toEqual([40, 0])
    expect(estimatedSeries(s, 'cost')).toEqual([10, 0])
    expect(estimatedSeries(stats([]), 'energy')).toBeNull()
  })
})
