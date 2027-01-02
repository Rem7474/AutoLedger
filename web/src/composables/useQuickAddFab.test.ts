import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRenderer, defineComponent, nextTick, ref, type App, type Ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { useVehicleStore } from '@/stores/vehicle'
import type { Vehicle } from '@/services/api'
import { useQuickAddFab, useSelectionHidesFab } from './useQuickAddFab'

// The tests run without a DOM: a renderer whose nodes are plain objects is enough to mount and unmount a component
const { createApp } = createRenderer<object, object>({
  createElement: () => ({}),
  createText: () => ({}),
  createComment: () => ({}),
  insert: () => {},
  remove: () => {},
  patchProp: () => {},
  setText: () => {},
  setElementText: () => {},
  parentNode: () => null,
  nextSibling: () => null,
})

const apps: App[] = []

// A page with a list of rows: it hides the "+" while its selection is not empty
function mountSelection(count: Ref<number>) {
  const app = createApp(
    defineComponent({
      setup() {
        useSelectionHidesFab(() => count.value > 0)
        return () => null
      },
    }),
  )
  app.mount({})
  apps.push(app)
  return () => {
    apps.splice(apps.indexOf(app), 1)
    app.unmount()
  }
}

function withVehicle(role?: Vehicle['role']) {
  const store = useVehicleStore()
  store.vehicles = role ? [{ id: 'v1', role, powertrain: 'EV' } as Vehicle] : []
  return useQuickAddFab()
}

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
  setActivePinia(createPinia())
})

afterEach(() => {
  apps.splice(0).forEach((app) => app.unmount())
  vi.unstubAllGlobals()
})

describe('useQuickAddFab', () => {
  it('has nothing to add to without a vehicle', () => {
    const { canQuickAdd, fabShown } = withVehicle()
    expect(canQuickAdd.value).toBe(false)
    expect(fabShown.value).toBe(false)
  })

  it.each(['OWNER', 'EDITOR'] as const)('offers the "+" to the %s of the active vehicle', (role) => {
    const { canQuickAdd, fabShown } = withVehicle(role)
    expect(canQuickAdd.value).toBe(true)
    expect(fabShown.value).toBe(true)
  })

  it('offers nothing to a viewer', () => {
    const { canQuickAdd, fabShown } = withVehicle('VIEWER')
    expect(canQuickAdd.value).toBe(false)
    expect(fabShown.value).toBe(false)
  })
})

describe('useSelectionHidesFab', () => {
  it('hides the "+" while rows are selected, and only the "+": there is still something to add to', async () => {
    const { canQuickAdd, fabShown } = withVehicle('OWNER')
    const count = ref(0)
    mountSelection(count)
    expect(fabShown.value).toBe(true)

    count.value = 1
    await nextTick()
    expect(fabShown.value).toBe(false)
    expect(canQuickAdd.value).toBe(true)

    // A second row is the same selection: clearing it once is enough
    count.value = 2
    await nextTick()
    count.value = 0
    await nextTick()
    expect(fabShown.value).toBe(true)
  })

  it('counts a selection that is already there when the list is mounted', () => {
    const { fabShown } = withVehicle('OWNER')
    mountSelection(ref(1))
    expect(fabShown.value).toBe(false)
  })

  it('gives the "+" back when the page is left with rows still selected', async () => {
    const { fabShown } = withVehicle('OWNER')
    const count = ref(0)
    const leave = mountSelection(count)
    count.value = 3
    await nextTick()
    expect(fabShown.value).toBe(false)

    leave()
    expect(fabShown.value).toBe(true)
  })

  it('waits for every selection to be cleared', async () => {
    const { fabShown } = withVehicle('OWNER')
    const first = ref(1)
    const second = ref(1)
    mountSelection(first)
    mountSelection(second)

    first.value = 0
    await nextTick()
    expect(fabShown.value).toBe(false)

    second.value = 0
    await nextTick()
    expect(fabShown.value).toBe(true)
  })
})
