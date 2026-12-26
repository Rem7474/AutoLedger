import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSSRApp, h } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { i18n, setLocale } from '@/i18n'
import { setDistanceUnit } from '@/units'
import PeriodCostPerDistance from './PeriodCostPerDistance.vue'

const month = (over = {}) => ({ month: '2026-10', distance_km: 1000, total: 300, energy: 100, insurance: 200, depreciation: 100, depreciation_known: true, ...over })
const render = async (months: unknown[]) => {
  const app = createSSRApp({ render: () => h(PeriodCostPerDistance, { months, currency: 'EUR' }) }).use(i18n)
  app.component('RouterLink', { template: '<a><slot /></a>' })
  return (await renderToString(app)).replace(/<!--.*?-->/g, '')
}

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined })
  setLocale('en')
})
afterEach(() => {
  vi.unstubAllGlobals()
  setDistanceUnit('km')
  setLocale('fr')
})

describe('cost per distance of the period', () => {
  it('gives one figure for all the months, per unit and per 100', async () => {
    const html = await render([month(), month({ distance_km: 3000 })])
    expect(html).toContain('€0.20/km')
    expect(html).toContain('€20.00 per 100 km')
    expect(html).toContain('4,000 km driven')
    expect(html).not.toContain('without depreciation')
  })

  it('follows the distance unit of the account', async () => {
    setDistanceUnit('mi')
    const html = await render([month()])
    expect(html).toContain('€0.644/mi')
    expect(html).toContain('€64.37 per 100 mi')
  })

  it('says when the depreciation is left out', async () => {
    expect(await render([month({ depreciation: 0, depreciation_known: false })])).toContain('without depreciation')
  })

  it('has no figure without a distance', async () => {
    const html = await render([month({ distance_km: 0 })])
    expect(html).not.toContain('per 100')
    expect(html).toContain('0 km driven')
  })
})
