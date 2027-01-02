import { computed, onMounted, ref, watch } from 'vue'
import { useVehicleStore } from '@/stores/vehicle'

// The floating "+" of a phone, and what leaves it room (the period bar, the bottom of a page).

const selections = ref(0)

/** Rows being selected are a contextual mode: the "+" steps aside while `active` is true. */
export function useSelectionHidesFab(active: () => boolean) {
  onMounted(() => {
    watch(
      active,
      (on, _previous, onCleanup) => {
        if (!on) return
        selections.value++
        onCleanup(() => selections.value--)
      },
      { immediate: true },
    )
  })
}

export function useQuickAddFab() {
  const vehicleStore = useVehicleStore()
  // There is something to add to: an active vehicle the user may edit
  const canQuickAdd = computed(() => !!vehicleStore.activeVehicle && vehicleStore.canEdit)
  const fabShown = computed(() => canQuickAdd.value && selections.value === 0)
  return { canQuickAdd, fabShown }
}
