import { beforeAll, describe, expect, it, vi } from 'vitest'
import { createSSRApp, h } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { createPinia } from 'pinia'
import { i18n } from '@/i18n'
import type { TodayHero as TodayHeroData } from '@/utils/todayHero'
import TodayHero from './TodayHero.vue'

beforeAll(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
})

const baseHero = (over: Partial<TodayHeroData> = {}): TodayHeroData => ({
  month: '2026-12',
  spent: 100,
  scheduled: 0,
  estimatedEnergy: 0,
  previous: { month: '2026-11', total: 389.47, share: 0.2568 },
  segments: [],
  ...over,
})

const render = (hero: TodayHeroData) => {
  const app = createSSRApp({ render: () => h(TodayHero as any, { hero }) })
    .use(createPinia())
    .use(i18n)
  app.component('RouterLink', { template: '<a><slot /></a>' })
  app.directive('dialog', {})
  return renderToString(app)
}

describe('TodayHero', () => {
  it('shows a clear message instead of a negative percentage when net spending is below zero', async () => {
    const html = await render(baseHero({ spent: -11.68, previous: { month: '2026-11', total: 389.47, share: -0.03 } }))
    expect(html).toContain('Aucune dépense nette en Décembre pour l&#39;instant')
    expect(html).not.toContain('-3 %')
  })

  it('shows the percentage share when spending is positive and below the previous month', async () => {
    const html = await render(baseHero({ spent: 194.74, previous: { month: '2026-11', total: 389.47, share: 0.5 } }))
    expect(html).toContain('Décembre en est à 50 % de ce total')
  })
})
