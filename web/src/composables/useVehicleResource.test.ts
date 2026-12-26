import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import { useVehicleResource } from './useVehicleResource'

const store = reactive<{ activeVehicle: { id: string } | null }>({ activeVehicle: { id: 'v1' } })
vi.mock('@/stores/vehicle', () => ({ useVehicleStore: () => store }))

// Each read waits until the test answers it
function setup() {
  const asked: { id: string; answer: (rows: string[]) => void; fail: (err: unknown) => void }[] = []
  const resource = useVehicleResource<string[]>(
    () => [],
    (id) => new Promise((answer, fail) => asked.push({ id, answer, fail })),
  )
  return { asked, resource }
}

describe('useVehicleResource', () => {
  beforeEach(() => {
    store.activeVehicle = { id: 'v1' }
  })

  it('reads the data of the active vehicle, and refreshes it without the loading state', async () => {
    const { asked, resource } = setup()
    const first = resource.load()
    expect(resource.loading.value).toBe(true)
    asked[0].answer(['a'])
    await first
    expect(resource.data.value).toEqual(['a'])
    expect(resource.loading.value).toBe(false)

    const refresh = resource.load(true)
    expect(resource.loading.value).toBe(false)
    expect(resource.data.value).toEqual(['a'])
    asked[1].answer(['a', 'b'])
    await refresh
    expect(resource.data.value).toEqual(['a', 'b'])
  })

  it('reads nothing without a vehicle', async () => {
    store.activeVehicle = null
    const { asked, resource } = setup()
    await resource.load()
    expect(asked).toEqual([])
    expect(resource.loading.value).toBe(false)
  })

  it('drops the late answer of the vehicle that was left', async () => {
    const { asked, resource } = setup()
    const slow = resource.load()
    store.activeVehicle = { id: 'v2' }
    const next = resource.load()
    asked[1].answer(['of v2'])
    await next
    asked[0].answer(['of v1'])
    await slow
    expect(asked.map((a) => a.id)).toEqual(['v1', 'v2'])
    expect(resource.data.value).toEqual(['of v2'])
  })

  it('drops an answer when the vehicle changed and nothing was asked for the new one yet', async () => {
    const { asked, resource } = setup()
    const load = resource.load()
    store.activeVehicle = { id: 'v2' }
    asked[0].answer(['of v1'])
    await load
    expect(resource.data.value).toEqual([])
    expect(resource.loading.value).toBe(false)
  })

  it('never leaves the data of the previous vehicle under a failed read, even a silent one', async () => {
    const { asked, resource } = setup()
    const first = resource.load()
    asked[0].answer(['of v1'])
    await first
    store.activeVehicle = { id: 'v2' }
    const next = resource.load(true)
    expect(resource.data.value).toEqual([])
    expect(resource.loading.value).toBe(true)
    asked[1].fail(new Error('down'))
    await next
    expect(resource.data.value).toEqual([])
    expect(resource.error.value).toBe('down')
  })

  it('keeps the list when a refresh fails and forgets the error once a retry works', async () => {
    const { asked, resource } = setup()
    const first = resource.load()
    asked[0].answer(['a'])
    await first
    const failed = resource.load(true)
    asked[1].fail({})
    await failed
    expect(resource.error.value).toBe('')
    expect(resource.data.value).toEqual(['a'])
    const retry = resource.load()
    asked[2].answer(['a'])
    await retry
    expect(resource.error.value).toBeNull()
  })

  it('ignores the failure of a read that was overtaken', async () => {
    const { asked, resource } = setup()
    const old = resource.load()
    const latest = resource.load()
    asked[0].fail(new Error('old'))
    await old
    expect(resource.error.value).toBeNull()
    expect(resource.loading.value).toBe(true)
    asked[1].answer(['new'])
    await latest
    expect(resource.data.value).toEqual(['new'])
  })
})
