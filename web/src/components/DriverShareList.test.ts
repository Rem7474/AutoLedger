import { describe, expect, it } from 'vitest'
import { createSSRApp, h } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { i18n } from '@/i18n'
import DriverShareList from './DriverShareList.vue'

const render = (shares: any[]) => renderToString(createSSRApp({ render: () => h(DriverShareList, { shares }) }).use(i18n))

describe('DriverShareList', () => {
  it('donne à chaque conducteur son nom, sa distance, sa part et une barre à la même mesure', async () => {
    const html = await render([
      { person_id: 'a', display_name: 'Camille', distance_km: 750, percentage: 75 },
      { person_id: 'b', display_name: 'Léa', distance_km: 250, percentage: 25 },
    ])
    expect(html).toContain('Camille')
    expect(html).toContain('Léa')
    expect(html).toContain('750')
    expect(html).toContain('width:25%')
    expect(html).toContain('aria-valuenow="75"')
  })

  it('borne la barre à la largeur disponible', async () => {
    expect(await render([{ person_id: 'a', display_name: 'Camille', distance_km: 1, percentage: 120 }])).toContain('width:100%')
  })
})
