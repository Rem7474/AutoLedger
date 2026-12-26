<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { Plus } from '@/icons'
import { useVehicleStore } from '@/stores/vehicle'
import { registerPageAdd } from '@/utils/pageAdd'

// The add button of a page. A phone has one add button, the "+" of the top bar: there this one is not drawn and its
// action heads the "+" sheet. It stays on the page when there is no "+" (a vehicle that is only viewed, or none yet).
// `plusLabel` names the action in that sheet when the button's own words are too short there; null leaves it out, for an
// action one of the sheet's tabs already covers.
const props = defineProps<{ label: string; plusLabel?: string | null }>()
const emit = defineEmits<{ click: [] }>()
const vehicleStore = useVehicleStore()
const hasPlus = computed(() => !!vehicleStore.activeVehicle && vehicleStore.canEdit)

let withdraw = () => {}
onMounted(() => {
  withdraw = registerPageAdd(() => (props.plusLabel === null ? null : { label: props.plusLabel ?? props.label, run: () => emit('click') }))
})
onBeforeUnmount(() => withdraw())
</script>

<template>
  <button type="button" class="btn btn-lg btn-primary" :class="{ 'max-md:hidden': hasPlus }" @click="emit('click')">
    <Plus class="h-4 w-4" aria-hidden="true" />
    {{ label }}
  </button>
</template>
