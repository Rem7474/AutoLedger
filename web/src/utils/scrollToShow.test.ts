import { describe, expect, it } from 'vitest'
import { scrollToShow } from './scrollToShow'

const view = { start: 0, size: 300, content: 500 }

describe('scrollToShow', () => {
  it('leaves an item that is already clear of the edges where it is', () => {
    expect(scrollToShow(view, { start: 60, size: 100 }, 20)).toBe(0)
  })

  it('scrolls to the end for the last item', () => {
    expect(scrollToShow(view, { start: 380, size: 120 }, 20)).toBe(200)
  })

  it('comes back to the start for the first item', () => {
    expect(scrollToShow({ ...view, start: 200 }, { start: 0, size: 100 }, 20)).toBe(0)
  })

  it('keeps an item cut by the right edge clear of the fade', () => {
    expect(scrollToShow(view, { start: 200, size: 120 }, 20)).toBe(40)
  })

  it('shows the beginning of an item wider than the view', () => {
    expect(scrollToShow(view, { start: 100, size: 350 }, 20)).toBe(80)
  })

  it('never scrolls a bar whose content fits', () => {
    expect(scrollToShow({ start: 0, size: 300, content: 250 }, { start: 150, size: 100 }, 20)).toBe(0)
  })
})
