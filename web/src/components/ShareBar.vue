<script setup lang="ts">
import { computed } from 'vue'

// The parts of a whole as one thin bar, above the list that names and counts them. A part with nothing to draw (zero,
// unknown, or money coming back) takes no room, and a very small one keeps a visible sliver. With no part to draw there
// is no bar, unless emptyLabel says what to write instead: a neutral bar with that text under it.
const props = withDefaults(defineProps<{ parts: { label: string; color: string; amount: number }[]; label: string; emptyLabel?: string }>(), { emptyLabel: '' })
const shown = computed(() => props.parts.filter((p) => p.amount > 0.005))
const total = computed(() => shown.value.reduce((sum, p) => sum + p.amount, 0))
</script>

<template>
  <div v-if="total > 0" class="flex h-2 overflow-hidden rounded-full bg-slate-800" role="img" :aria-label="label">
    <span v-for="p in shown" :key="p.label" class="h-full min-w-1" :style="{ width: `${(p.amount / total) * 100}%`, backgroundColor: p.color }"></span>
  </div>
  <div v-else-if="emptyLabel" class="space-y-1.5">
    <div class="h-2 rounded-full bg-slate-700" aria-hidden="true"></div>
    <p class="text-xs text-slate-400">{{ emptyLabel }}</p>
  </div>
</template>
