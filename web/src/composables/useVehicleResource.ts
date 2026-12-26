import { ref, type Ref } from 'vue'
import { useVehicleStore } from '@/stores/vehicle'

/**
 * Data of the active vehicle, read with `read`. An answer is kept only when it is the latest one asked for and its
 * vehicle is still the active one, and the data of another vehicle never stays on screen, even when the read fails.
 *
 * `load(true)` refreshes what is shown without going back to the loading state.
 */
export function useVehicleResource<T>(empty: () => T, read: (vehicleId: string) => Promise<T>) {
  const vehicleStore = useVehicleStore()
  const data = ref(empty()) as Ref<T>
  const loading = ref(false)
  const error = ref<string | null>(null)
  let shownFor: string | null = null
  let generation = 0

  async function load(silent = false) {
    const vehicleId = vehicleStore.activeVehicle?.id
    if (!vehicleId) return
    const mine = ++generation
    const otherVehicle = shownFor !== null && shownFor !== vehicleId
    if (otherVehicle) data.value = empty()
    shownFor = vehicleId
    if (!silent || otherVehicle) loading.value = true
    error.value = null
    const current = () => mine === generation && vehicleStore.activeVehicle?.id === vehicleId
    try {
      const answer = await read(vehicleId)
      if (current()) data.value = answer
    } catch (err) {
      if (current()) error.value = (err as Error)?.message ?? ''
    } finally {
      if (mine === generation) loading.value = false
    }
  }

  return { data, loading, error, load }
}
