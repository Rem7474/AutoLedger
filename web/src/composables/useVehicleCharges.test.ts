import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive, ref } from 'vue'
import { api } from '@/services/api'
import { useVehicleCharges } from './useVehicleCharges'

vi.mock('@/services/api', () => ({ api: { getCharges: vi.fn() } }))
const store = reactive<{ activeVehicle: { id: string } | null }>({ activeVehicle: { id: 'v1' } })
vi.mock('@/stores/vehicle', () => ({ useVehicleStore: () => store }))

const page = (ids: string[], total = ids.length, without = 0) => ({ charges: ids.map((id) => ({ id })), total, charges_without_cost: without }) as any

describe('useVehicleCharges', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    store.activeVehicle = { id: 'v1' }
  })

  it('reads the charges page by page with the filter of the page', async () => {
    const missing = ref(true)
    const charges = useVehicleCharges(missing)
    vi.mocked(api.getCharges).mockResolvedValueOnce(page(['a'], 2, 2)).mockResolvedValueOnce(page(['b'], 2, 2))
    await charges.load()
    await charges.loadMore()
    expect(charges.items.value.map((c) => c.id)).toEqual(['a', 'b'])
    expect(charges.withoutCost.value).toBe(2)
    expect(api.getCharges).toHaveBeenLastCalledWith('v1', { page: 2, limit: 20, missingCost: true })
  })

  it('reads nothing without a vehicle', async () => {
    store.activeVehicle = null
    await useVehicleCharges(ref(false)).load()
    expect(api.getCharges).not.toHaveBeenCalled()
  })

  it('drops the late answer of the vehicle that was left', async () => {
    let answerV1!: (v: any) => void
    vi.mocked(api.getCharges).mockImplementation((id: string) => (id === 'v1' ? new Promise((r) => (answerV1 = r)) : Promise.resolve(page(['of v2']))))
    const charges = useVehicleCharges(ref(false))
    const slow = charges.load()
    store.activeVehicle = { id: 'v2' }
    await charges.load()
    answerV1(page(['of v1'], 9, 9))
    await slow
    expect(charges.items.value.map((c) => c.id)).toEqual(['of v2'])
    expect(charges.total.value).toBe(1)
    expect(charges.withoutCost.value).toBe(0)
  })

  it('empties the list of the previous vehicle when the next one cannot be read', async () => {
    const charges = useVehicleCharges(ref(false))
    vi.mocked(api.getCharges).mockResolvedValueOnce(page(['a'], 1, 1)).mockRejectedValueOnce(new Error('down'))
    await charges.load()
    store.activeVehicle = { id: 'v2' }
    const load = charges.load(true)
    expect(charges.items.value).toEqual([])
    expect(charges.loading.value).toBe(true)
    await load
    expect(charges.error.value).toBe('down')
    expect(charges.withoutCost.value).toBe(0)
  })
})
