import { describe, expect, it } from 'vitest'

function drawsDialog(source: string): boolean {
  return [...source.matchAll(/<ModalShell\b([^>]*?)>/gs)].some((tag) => !/(^|\s)pane(\s|$)/.test(tag[1]))
}

describe('modal rules', () => {
  it('tells a panel from a dialog by its pane attribute', () => {
    expect(drawsDialog('<ModalShell pane v-model:open="open" size="sm">')).toBe(false)
    expect(drawsDialog('<ModalShell\n  v-model:open="open"\n  pane\n>')).toBe(false)
    expect(drawsDialog('<ModalShell v-model:open="open" :title="plane">')).toBe(true)
  })
})
