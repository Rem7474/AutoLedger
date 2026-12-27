<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { Plus } from '@/icons'
import { useVehicleStore } from '@/stores/vehicle'
import { registerPageAdd } from '@/utils/pageAdd'
import type { AddKind } from '@/utils/quickAdd'

// The add button of a page. A phone has one add button, the "+" of the top bar: there this one is not drawn and its
// action heads the "+" list. It stays on the page when there is no "+" (a vehicle that is only viewed, or none yet).
// `kind` is the line of that list the action stands for. Without it the action is a line of its own, named by `plusLabel`
// when the button's own words are too short there; null leaves it out, for an action the list already covers.
const props = defineProps<{ label: string; plusLabel?: string | null; kind?: AddKind }>()
const emit = defineEmits<{ click: [] }>()
const vehicleStore = useVehicleStore()
const hasPlus = computed(() => !!vehicleStore.activeVehicle && vehicleStore.canEdit)

let withdraw = () => {}
onMounted(() => {
  withdraw = registerPageAdd(() => (props.plusLabel === null ? null : { label: props.plusLabel ?? props.label, kind: props.kind, run: () => emit('click') }))
})
onBeforeUnmount(() => withdraw())
</script>

<template>
  <button type="button" class="btn btn-lg btn-primary" :class="{ 'max-md:hidden': hasPlus }" @click="emit('click')">
    <Plus class="h-4 w-4" aria-hidden="true" />
    {{ label }}
  </button>
</template>
