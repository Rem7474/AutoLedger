<script setup lang="ts">
import ListItem from '@/components/ListItem.vue'

// The drive list while it loads: the row of a drive (round glyph, route, quiet line, cost) with bars in place of its text.
</script>

<template>
  <div class="space-y-2 animate-pulse" role="status" aria-busy="true">
    <span class="sr-only">{{ $t('common.loading') }}</span>
    <ListItem v-for="i in 6" :key="i" aria-hidden="true">
      <template #lead><div class="size-10 rounded-full bg-slate-800"></div></template>
      <template #title><span class="inline-block h-3.5 w-3/4 rounded bg-slate-800 align-middle"></span></template>
      <template #subtitle><span class="inline-block h-3 w-1/3 rounded bg-slate-800/70 align-middle"></span></template>
      <template #value><span class="inline-block h-3.5 w-14 rounded bg-slate-800 align-middle"></span></template>
    </ListItem>
  </div>
</template>
