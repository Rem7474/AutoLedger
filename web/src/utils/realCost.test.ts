import { describe, expect, it } from 'vitest'
import { realCostOver } from './realCost'

const m = (over = {}) => ({ month: '2026-10', distance_km: 200, total: 900, energy: 60, tires: 800, tires_amortized: 20, insurance: 40, depreciation: 80, depreciation_known: true, ...over })

describe('realCostOver', () => {
  it('spreads the costs and adds the depreciation, net of the carpools', () => {
    const real = realCostOver([m(), m({ carpool_revenue: 40 })])
    expect(real.perKm).toBeCloseTo(360 / 400)
    expect(real.distanceKm).toBe(400)
  })

  it('has no cost per km without a distance or when the passengers paid it all', () => {
    expect(realCostOver([m({ distance_km: 0 })]).perKm).toBeNull()
    expect(realCostOver([m({ carpool_revenue: 500 })]).perKm).toBeNull()
    expect(realCostOver([]).perKm).toBeNull()
  })

  it('says when one month leaves the depreciation out, and what is estimated', () => {
    expect(realCostOver([m(), m()]).depreciationKnown).toBe(true)
    expect(realCostOver([m(), m({ depreciation: 0, depreciation_known: false })]).depreciationKnown).toBe(false)
    expect(realCostOver([m({ smoothed_energy: 12 }), m(), m({ smoothed_energy: 3 })]).estimatedEnergy).toBe(15)
  })
})
