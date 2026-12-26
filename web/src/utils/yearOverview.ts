import { buildMonthBreakdown } from '@/utils/dashboard'

export interface YearBarSegment {
  key: string
  color: string
  amount: number
}

export interface YearBar {
  /** The "YYYY-MM" month. */
  month: string
  /** Cash paid in the month, net of what the passengers paid back. */
  total: number
  /** The month still running: drawn apart, and left out of the figures. */
  partial: boolean
  /** The themes of the month, in the order of the legend, each cut down to the net total. */
  segments: YearBarSegment[]
}

export interface YearOverview {
  /** The complete months of the window, oldest first, then the month in progress when the list holds it. */
  bars: YearBar[]
  /** The complete months the figures read, at most 12, from the first month with spending. */
  months: number
  /** What was paid over them, net of the carpools. */
  total: number
  average: number
  /** The part of the total that is energy priced for a distance without drive data. */
  estimatedEnergy: number
  /** Real cost per km over them, net of the carpools; null when it is unknown. */
  perKm: number | null
  /** False when a month of the window leaves the depreciation out of the real cost. */
  depreciationKnown: boolean
  /** The largest bar, the top of the scale. */
  max: number
}

const WINDOW = 12

/**
 * The last 12 complete months and the month in progress. The total, the average and the bars are the cash paid, net of the
 * carpools; the cost per km is the real cost, spread and with the depreciation. The figures read the complete months only, so that a few days of the month in progress do not pull
 * them down; the month in progress is drawn as a thirteenth bar. Null with fewer than two complete months: a single bar
 * is not an overview.
 */
export function yearOverview(monthlyCosts: any[] | undefined, currentMonth: string, currency: string): YearOverview | null {
  const list = (monthlyCosts ?? []).filter((m) => typeof m?.month === 'string')
  const bar = (raw: any, partial: boolean): YearBar => {
    const { items, netTotal } = buildMonthBreakdown(raw, 'cash', currency)
    const shown = items.filter((i) => i.displayAmount > 0)
    const gross = shown.reduce((sum, i) => sum + i.displayAmount, 0)
    const scale = gross > 0 && netTotal > 0 ? netTotal / gross : 0
    return {
      month: raw.month, total: netTotal, partial,
      segments: shown.map((i) => ({ key: i.key, color: i.color, amount: i.displayAmount * scale })).filter((s) => s.amount > 0),
    }
  }
  // The months before the first spending are not part of the vehicle's history: they would only drag the average down.
  const history = list.filter((m) => m.month < currentMonth).sort((a, b) => a.month.localeCompare(b.month)).map((m) => bar(m, false))
  const first = history.findIndex((b) => b.total > 0)
  const bars = first < 0 ? [] : history.slice(first).slice(-WINDOW)
  if (bars.length < 2) return null
  const total = bars.reduce((sum, b) => sum + b.total, 0)
  const shown = new Set(bars.map((b) => b.month))
  const real = list.filter((m) => shown.has(m.month)).map((m) => buildMonthBreakdown(m, 'economic', currency))
  const distance = real.reduce((sum, r) => sum + r.distanceKm, 0)
  const realCost = real.reduce((sum, r) => sum + r.economicNetTotal, 0)
  const current = list.find((m) => m.month === currentMonth)
  const all: YearBar[] = current ? [...bars, bar(current, true)] : bars
  return {
    bars: all,
    months: bars.length,
    total,
    average: total / bars.length,
    estimatedEnergy: list.filter((m) => shown.has(m.month)).reduce((sum, m) => sum + (Number(m.smoothed_energy) || 0), 0),
    perKm: distance > 0 && realCost > 0 ? realCost / distance : null,
    depreciationKnown: real.every((r) => r.depreciationKnown),
    max: Math.max(...all.map((b) => b.total), 0),
  }
}
