<script setup lang="ts">
import { computed } from 'vue'

// The parts of a whole as one thin bar, above the list that names and counts them.
const props = defineProps<{ parts: { label: string; color: string; amount: number }[]; label: string }>()
const total = computed(() => props.parts.reduce((sum, p) => sum + p.amount, 0))
</script>

<template>
  <div v-if="total > 0" class="flex h-2 overflow-hidden rounded-full bg-slate-800" role="img" :aria-label="label">
    <span v-for="p in parts" :key="p.label" class="h-full" :style="{ width: `${(p.amount / total) * 100}%`, backgroundColor: p.color }"></span>
  </div>
</template>
