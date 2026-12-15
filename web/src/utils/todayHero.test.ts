import { describe, expect, it } from 'vitest'
import { previousMonthOf, todayHero } from '@/utils/todayHero'

const month = { month: '2026-11', total: 300, scheduled: 100, distance_km: 400, energy: 120, tolls: 30, tires: 0, tires_amortized: 0, maintenance: 0, maintenance_amortized: 0, insurance: 100, financing: 0, financing_amortized: 0, other: 50, carpool_revenue: 0 }

describe('todayHero', () => {
  it('has nothing without a month', () => {
    expect(todayHero(null, 'EUR')).toBeNull()
    expect(todayHero(undefined, 'EUR')).toBeNull()
  })

  it('reads the economic cost of the month in progress (ignoring cash-only scheduled)', () => {
    const hero = todayHero({ ...month, tires_amortized: 40, financing_amortized: 100 }, 'EUR')!
    expect(hero.spent).toBe(440)
    expect(hero.scheduled).toBe(0)
    expect(hero.previous).toBeNull()
  })

  it('takes what the passengers paid back off the economic cost', () => {
    expect(todayHero({ ...month, carpool_revenue: 40 }, 'EUR')!.spent).toBe(260)
  })

  it('orders the themes from the largest and leaves the empty ones out', () => {
    const hero = todayHero(month, 'EUR')!
    expect(hero.segments.map((s) => s.key)).toEqual(['energy', 'insurance', 'other', 'tolls'])
    expect(hero.segments[0].sharePct).toBeCloseTo(40)
  })

  it('reads the month in progress against the last full month on the economic basis, not against itself', () => {
    const october = { ...month, month: '2026-10', energy: 320, tires_amortized: 200, scheduled: 0, distance_km: 1000 }
    // october economic = 320 + 30 + 200 + 100 + 50 = 700; november economic = 300
    const hero = todayHero(month, 'EUR', [october, month])!
    expect(hero.previous).toEqual({ month: '2026-10', total: 700, share: 300 / 700 })
  })
})

describe('previousMonthOf', () => {
  const full = (m: string, over = {}) => ({ ...month, month: m, energy: 220, scheduled: 0, distance_km: 800, ...over })

  it('is net of what the passengers paid', () => {
    // full('2026-10') economic = 220 + 30 + 100 + 50 = 400; net of 80 = 320
    expect(previousMonthOf([full('2026-10', { carpool_revenue: 80 })], '2026-11', 160, 'EUR')).toMatchObject({ total: 320, share: 0.5 })
  })

  it('takes the latest earlier month, whatever the order of the list', () => {
    expect(previousMonthOf([full('2026-09'), full('2026-10', { energy: 20, insurance: 100 }), full('2026-11')], '2026-11', 0, 'EUR')).toMatchObject({ month: '2026-10', total: 200 })
    expect(previousMonthOf([full('2026-10', { energy: 20 }), full('2026-09')], '2026-11', 0, 'EUR')!.month).toBe('2026-10')
  })

  it('skips a month with no economic cost, and has nothing when none is left', () => {
    expect(previousMonthOf([full('2026-09'), full('2026-10', { energy: 0, tolls: 0, insurance: 0, other: 0 })], '2026-11', 0, 'EUR')!.month).toBe('2026-09')
    expect(previousMonthOf([full('2026-11')], '2026-11', 0, 'EUR')).toBeNull()
    expect(previousMonthOf(undefined, '2026-11', 0, 'EUR')).toBeNull()
  })

  it('goes past 1 when the month in progress has already spent more', () => {
    expect(previousMonthOf([full('2026-10')], '2026-11', 500, 'EUR')!.share).toBeCloseTo(1.25)
  })
})
