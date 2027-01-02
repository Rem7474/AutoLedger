import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { coveredHeight, useKeyboardInset } from './useKeyboardInset'

describe('coveredHeight', () => {
  it('is the height under the keyboard', () => {
    expect(coveredHeight(844, { height: 508, offsetTop: 0, scale: 1 })).toBe(336)
  })
  it('leaves out what the visual viewport has scrolled past', () => {
    expect(coveredHeight(844, { height: 508, offsetTop: 100, scale: 1 })).toBe(236)
  })
  it('is never negative', () => {
    expect(coveredHeight(800, { height: 844, offsetTop: 0, scale: 1 })).toBe(0)
  })
  it('is zero on a pinch zoom', () => {
    expect(coveredHeight(844, { height: 422, offsetTop: 0, scale: 2 })).toBe(0)
  })
})

describe('useKeyboardInset', () => {
  afterEach(() => vi.unstubAllGlobals())

  function fakeWindow() {
    const viewport = Object.assign(new EventTarget(), { height: 844, offsetTop: 0, scale: 1 })
    const add = vi.spyOn(viewport, 'addEventListener')
    const remove = vi.spyOn(viewport, 'removeEventListener')
    vi.stubGlobal('window', { innerHeight: 844, visualViewport: viewport })
    const open = (height: number) => {
      viewport.height = height
      viewport.dispatchEvent(new Event('resize'))
    }
    return { add, remove, open }
  }

  it('listens only while the layer is open', async () => {
    const { add, remove, open } = fakeWindow()
    const active = ref(false)
    const scope = effectScope()
    const inset = scope.run(() => useKeyboardInset(() => active.value))!
    expect(add).not.toHaveBeenCalled()

    active.value = true
    await nextTick()
    open(508)
    expect(inset.covered.value).toBe(336)
    expect(inset.visibleHeight.value).toBe(508)

    active.value = false
    await nextTick()
    expect(remove).toHaveBeenCalledTimes(2)
    expect(inset.covered.value).toBe(0)
    expect(inset.visibleHeight.value).toBeNull()
    scope.stop()
  })

  it('removes its listeners when the component goes away', () => {
    const { remove } = fakeWindow()
    const scope = effectScope()
    scope.run(() => useKeyboardInset(() => true))
    scope.stop()
    expect(remove).toHaveBeenCalledTimes(2)
  })
})
