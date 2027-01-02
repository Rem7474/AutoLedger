<script setup lang="ts">
import type { MemberKmShare } from '@/services/api'
import { formatPercent } from '@/utils/numbers'
import { formatDistance } from '@/units'

// The distance each driver drove, one bar per driver with their figures.
defineProps<{ shares: MemberKmShare[] }>()
</script>

<template>
  <div class="space-y-3">
    <div v-for="member in shares" :key="member.person_id" class="space-y-1.5">
      <div class="flex items-center justify-between gap-3 text-xs">
        <span class="font-medium text-slate-200 truncate" :title="member.display_name">{{ member.display_name }}</span>
        <span class="text-slate-400 shrink-0 tabular-nums">
          {{ formatDistance(member.distance_km) }} ({{ formatPercent(member.percentage) }})
        </span>
      </div>
      <div class="h-2 w-full bg-slate-800 rounded-full overflow-hidden" role="progressbar" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="Math.round(Math.min(100, Math.max(0, member.percentage)))" :aria-label="member.display_name">
        <div class="h-full bg-slate-300 rounded-full transition-all duration-500" :style="{ width: `${Math.min(100, Math.max(0, member.percentage))}%` }"></div>
      </div>
    </div>
  </div>
</template>
