import { describe, expect, it } from 'vitest'
import type { ChargeClass } from '@/components/dashboard/energyStats'
import { speedBreakdownRows } from './chargingBreakdown'

const cls = (c: ChargeClass['class'], kwh: number, price?: number, withoutCost = 0): ChargeClass => ({
  class: c, sessions: 3, kwh_added: kwh, energy_cost: 0, price_per_kwh: price, priced_kwh: kwh, sessions_without_cost: withoutCost,
})

describe('speedBreakdownRows', () => {
  it('computes each share over the energy of the classes shown and drops a class with no energy', () => {
    const rows = speedBreakdownRows([cls('AC', 30, 0.2), cls('DC', 10, 0.5, 1), cls('UNKNOWN', 0)], (c) => c)
    expect(rows.map((r) => [r.key, r.sharePct, r.pricePerKwh, r.unknownSessions])).toEqual([
      ['AC', 75, 0.2, 0],
      ['DC', 25, 0.5, 1],
    ])
  })

  it('reads a missing price as null and a zero total as no share', () => {
    expect(speedBreakdownRows([cls('AC', 12)], (c) => c)[0].pricePerKwh).toBeNull()
    expect(speedBreakdownRows([], (c) => c)).toEqual([])
  })
})
