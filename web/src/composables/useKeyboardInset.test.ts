import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref, shallowRef } from 'vue'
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

  const flush = () => nextTick()

  // A focused element of the given kind, and a panel that holds it or not
  function focused({ field = true, inside = true } = {}) {
    const element = { matches: vi.fn(() => field), scrollIntoView: vi.fn() }
    vi.stubGlobal('document', { activeElement: element })
    const panel = shallowRef({ contains: () => inside } as unknown as HTMLElement)
    return { element, panel }
  }

  function openLayer(panel: ReturnType<typeof focused>['panel']) {
    const scope = effectScope()
    const inset = scope.run(() => useKeyboardInset(() => true, panel))!
    return { scope, inset }
  }

  function fakeWindow() {
    const viewport = Object.assign(new EventTarget(), { height: 844, offsetTop: 0, scale: 1 })
    const add = vi.spyOn(viewport, 'addEventListener')
    const remove = vi.spyOn(viewport, 'removeEventListener')
    vi.stubGlobal('window', { innerHeight: 844, visualViewport: viewport })
    const open = (height: number) => {
      viewport.height = height
      viewport.dispatchEvent(new Event('resize'))
    }
    return { add, remove, open, viewport }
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

  it('scrolls the focused field back into view each time the keyboard takes more room', async () => {
    const { open } = fakeWindow()
    const { element, panel } = focused()
    const { scope } = openLayer(panel)

    open(508)
    await flush()
    expect(element.matches).toHaveBeenCalledWith('input, select, textarea')
    expect(element.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest' })

    open(460)
    await flush()
    expect(element.scrollIntoView).toHaveBeenCalledTimes(2)
    scope.stop()
  })

  it('does not scroll when the keyboard closes', async () => {
    const { open } = fakeWindow()
    const { element, panel } = focused()
    const { scope } = openLayer(panel)
    open(508)
    await flush()
    element.scrollIntoView.mockClear()

    open(844)
    await flush()
    expect(element.scrollIntoView).not.toHaveBeenCalled()
    scope.stop()
  })

  it.each([
    ['outside the panel', { inside: false }],
    ['a button', { field: false }],
  ])('does not scroll a focused element that is %s', async (_, kind) => {
    const { open } = fakeWindow()
    const { element, panel } = focused(kind)
    const { scope, inset } = openLayer(panel)

    open(508)
    await flush()
    expect(inset.covered.value).toBe(336)
    expect(element.scrollIntoView).not.toHaveBeenCalled()
    scope.stop()
  })

  it('covers nothing once the open layer is pinch zoomed', () => {
    const { open, viewport } = fakeWindow()
    const scope = effectScope()
    const inset = scope.run(() => useKeyboardInset(() => true))!
    open(508)

    viewport.scale = 2
    open(422)
    expect(inset.covered.value).toBe(0)
    expect(inset.visibleHeight.value).toBeNull()
    scope.stop()
  })

  it('covers nothing in a browser without a visual viewport', () => {
    vi.stubGlobal('window', { innerHeight: 844 })
    const scope = effectScope()
    const inset = scope.run(() => useKeyboardInset(() => true))!
    expect(inset.covered.value).toBe(0)
    expect(inset.visibleHeight.value).toBeNull()
    expect(() => scope.stop()).not.toThrow()
  })
})
