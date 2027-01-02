import { describe, expect, it } from 'vitest'
import { createSSRApp, h } from 'vue'
import { renderToString } from '@vue/server-renderer'
import ShareBar from './ShareBar.vue'

const part = (label: string, amount: number) => ({ label, color: '#fff', amount })
const render = (parts: ReturnType<typeof part>[], emptyLabel?: string) =>
  renderToString(createSSRApp({ render: () => h(ShareBar, { parts, label: 'Costs', emptyLabel }) }))
const widths = (html: string) => [...html.matchAll(/width:([\d.]+)%/g)].map((m) => Number(m[1]))

describe('ShareBar', () => {
  it('gives each part its share of the whole', async () => {
    const shares = widths(await render([part('a', 60), part('b', 30), part('c', 10)]))
    expect(shares).toEqual([60, 30, 10])
    expect(shares.reduce((sum, w) => sum + w, 0)).toBeCloseTo(100, 5)
  })

  it('leaves out zero, unknown and negative parts, which do not count in the shares', async () => {
    const html = await render([part('a', 75), part('zero', 0), part('refund', -50), part('unknown', Number.NaN), part('b', 25)])
    expect(widths(html)).toEqual([75, 25])
  })

  it('keeps a visible sliver for a part under 1 %', async () => {
    const html = await render([part('a', 999), part('tiny', 1)])
    expect(widths(html)).toEqual([99.9, 0.1])
    expect(html.match(/min-w-1/g)).toHaveLength(2)
  })

  it('fills the bar with a single part', async () => {
    expect(widths(await render([part('a', 12.5)]))).toEqual([100])
  })

  it('draws nothing without a part, or writes the empty text under a neutral bar', async () => {
    for (const parts of [[], [part('a', 0), part('refund', -3)]]) {
      expect(await render(parts)).not.toContain('role="img"')
      expect(await render(parts)).not.toContain('<div')
      const html = await render(parts, 'No cost')
      expect(html).toContain('No cost')
      expect(html).toContain('bg-slate-700')
      expect(widths(html)).toEqual([])
    }
  })
})
