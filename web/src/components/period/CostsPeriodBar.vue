<script setup lang="ts">
import PeriodBar from '@/components/period/PeriodBar.vue'
import { usePeriod } from '@/composables/usePeriod'

// Mounted only on tabs that read the shared cost period, so a sibling tab with its own period scope
// (e.g. FuelLogsPanel using usePeriod('fuel')) never competes for the URL query parameter.
const { period, label, rounded, canPrevious, canNext, set, step } = usePeriod('costs')
</script>

<template>
  <div class="md:sticky md:top-[4.25rem] md:z-30 md:bg-slate-950/90 md:py-2 md:backdrop-blur-md">
    <PeriodBar :period="period" :label="label" :rounded="rounded" :can-previous="canPrevious" :can-next="canNext" @step="step" @pick="set" />
  </div>
</template>
