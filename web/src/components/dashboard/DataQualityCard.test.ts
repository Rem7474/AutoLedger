import { describe, expect, it, vi } from 'vitest'
import { createSSRApp, h } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { i18n } from '@/i18n'
import DataQualityCard from './DataQualityCard.vue'

vi.mock('@/stores/vehicle', () => ({ useVehicleStore: () => ({ currency: 'EUR', capabilities: { sync: false, charges: true, refuels: false } }) }))

const tco = (completeness: object, rest: object = {}) => ({
  completeness: { is_complete: false, score_pct: 99, dimensions: [{ key: 'insurance', applicable: true, score_pct: 100 }], ...completeness },
  ...rest,
})
const render = async (props: object) => {
  const app = createSSRApp({ render: () => h(DataQualityCard, { vehicleId: 'v1', initialAlerts: [], ...props } as any) }).use(i18n)
  app.component('router-link', { props: ['to'], template: '<a :href="to"><slot /></a>' })
  return renderToString(app)
}

describe('DataQualityCard', () => {
  it('ne prend pas de place quand les chiffres sont complets et qu\'aucune saisie n\'est douteuse', async () => {
    expect(await render({ tco: tco({ is_complete: true, score_pct: 100 }) })).not.toContain('<section')
  })

  it('dit la note, le mode de suivi et ce qui reste à compléter sur une ligne qui s\'ouvre', async () => {
    const html = await render({ tco: tco({ insurance_missing: true }) })
    expect(html).toContain('TCO consolidé à 99 %')
    expect(html).toContain('Suivi déclaratif · 1 point à compléter')
    expect(html).toContain('aria-expanded="false"')
  })

  it('n\'ouvre rien quand il n\'y a pas encore de note ni rien à compléter', async () => {
    const html = await render({ tco: tco({ score_available: false, dimensions: [] }) })
    expect(html).toContain('Pas assez de données pour noter le TCO')
    expect(html).not.toContain('aria-expanded')
  })

  it('signale une note trop basse en ambre', async () => {
    expect(await render({ tco: tco({ score_pct: 30 }) })).toContain('text-warning-400')
    expect(await render({ tco: tco({ score_pct: 80 }) })).not.toContain('text-warning-400')
  })
})
