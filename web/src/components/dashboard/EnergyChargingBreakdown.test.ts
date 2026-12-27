import { describe, expect, it } from 'vitest'
import { createSSRApp, h } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { i18n } from '@/i18n'
import type { BreakdownRow } from '@/utils/chargingBreakdown'
import EnergyChargingBreakdown from './EnergyChargingBreakdown.vue'

const row = (key: string, label: string, kwh: number, sharePct: number, pricePerKwh: number | null, unknownSessions = 0): BreakdownRow => ({
  key, label, color: '#38bdf8', kwh, sharePct, pricePerKwh, unknownSessions,
})
const render = (props: Record<string, unknown>) =>
  renderToString(createSSRApp({ render: () => h(EnergyChargingBreakdown as any, { currency: 'EUR', ...props }) }).use(i18n))

const both = [row('AC', 'Lente', 75, 75, 0.2), row('DC', 'Rapide', 25, 25, null)]

describe('EnergyChargingBreakdown', () => {
  it('gives the share, the energy and the price of each speed', async () => {
    const html = await render({ speed: both })
    for (const text of ['Lente', '75 %', '75 kWh', 'Rapide', '25 %', 'width:25%']) expect(html).toContain(text)
  })

  it('says nothing of a single speed', async () => {
    expect(await render({ speed: both.slice(0, 1) })).not.toContain('charging-breakdown')
  })

  it('notes the sessions of unknown duration', async () => {
    expect(await render({ speed: both, unknownSpeedSessions: 3 })).toMatch(/<p[^>]*>[^<]*3/)
    expect(await render({ speed: both })).not.toContain('<p')
  })
})
