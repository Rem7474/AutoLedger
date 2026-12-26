import { buildMonthBreakdown } from '@/utils/dashboard'

export interface RealCost {
  /** Real cost per km over the months, net of the carpools; null when it is unknown. */
  perKm: number | null
  distanceKm: number
  /** False when a month leaves the depreciation out of the real cost. */
  depreciationKnown: boolean
  /** Energy priced for a distance without drive data: part of the cash paid, with no recorded line. */
  estimatedEnergy: number
}

/** The real cost of a run of months, read the same way on every page: each amount spread, the depreciation included. */
export function realCostOver(months: any[]): RealCost {
  const rows = months.map((m) => buildMonthBreakdown(m, 'economic'))
  const distance = rows.reduce((sum, r) => sum + r.distanceKm, 0)
  const cost = rows.reduce((sum, r) => sum + r.economicNetTotal, 0)
  return {
    perKm: distance > 0 && cost > 0 ? cost / distance : null,
    distanceKm: distance,
    depreciationKnown: rows.every((r) => r.depreciationKnown),
    estimatedEnergy: months.reduce((sum, m) => sum + (Number(m.smoothed_energy) || 0), 0),
  }
}
