<script setup lang="ts">
import { ref } from 'vue'
import { ChevronDown } from '@/icons'

// Charts that come after the one a page shows: a closed line with a title, whose content is set up the first time it
// is opened (a chart drawn in a hidden box has no size).
defineProps<{ title: string; hint?: string }>()
const opened = ref(false)
function onToggle(event: Event) {
  if ((event.target as HTMLDetailsElement).open) opened.value = true
}
</script>

<template>
  <details class="group" @toggle="onToggle">
    <summary class="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-sm font-bold text-white [&::-webkit-details-marker]:hidden">
      <span class="min-w-0">
        {{ title }}
        <span v-if="hint" class="mt-0.5 block text-xs font-normal text-slate-400">{{ hint }}</span>
      </span>
      <ChevronDown class="h-4 w-4 shrink-0 text-slate-400 transition-transform group-open:rotate-180" aria-hidden="true" />
    </summary>
    <div v-if="opened" class="space-y-4 pt-3"><slot /></div>
  </details>
</template>
