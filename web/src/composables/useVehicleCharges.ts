import { ref, type Ref } from 'vue'
import { api } from '@/services/api'
import { useInfiniteList } from '@/composables/useInfiniteList'
import { useVehicleStore } from '@/stores/vehicle'

const PAGE_SIZE = 20

/** The charges of the active vehicle, page by page, all of them or only the ones without a cost. */
export function useVehicleCharges(missingCostOnly: Ref<boolean>) {
  const vehicleStore = useVehicleStore()
  const withoutCost = ref(0)
  let shownFor: string | null = null

  const list = useInfiniteList<any>(async (page) => {
    const vehicleId = shownFor!
    const res = await api.getCharges(vehicleId, { page, limit: PAGE_SIZE, missingCost: missingCostOnly.value })
    if (vehicleId === shownFor) withoutCost.value = res.charges_without_cost || 0
    return { items: res.charges, total: res.total || 0 }
  })

  async function load(silent = false) {
    const vehicleId = vehicleStore.activeVehicle?.id
    if (!vehicleId) return
    const otherVehicle = shownFor !== null && shownFor !== vehicleId
    if (otherVehicle) {
      list.items.value = []
      list.total.value = 0
      withoutCost.value = 0
    }
    shownFor = vehicleId
    await list.load(silent && !otherVehicle)
  }

  return { ...list, withoutCost, load }
}
