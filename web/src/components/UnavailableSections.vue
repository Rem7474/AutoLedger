<script setup lang="ts">
import { computed } from 'vue'
import { AlertTriangle, RefreshCw } from '@/icons'
import { intlLocale, t } from '@/i18n'
import type { SectionName } from '@/utils/unavailableSections'

// Said above the page when parts of it could not be read: what is missing is a failure, not an empty record.
const props = defineProps<{ sections: SectionName[] }>()
defineEmits<{ retry: [] }>()
const names = computed(() => new Intl.ListFormat(intlLocale(), { type: 'conjunction' }).format(props.sections.map((s) => t(`dashboard.unavailable.sections.${s}`))))
</script>

<template>
  <div v-if="sections.length" role="status" data-testid="unavailable-sections" class="flex flex-col gap-3 rounded-2xl border border-warning-500/30 bg-warning-500/10 p-4 text-sm sm:flex-row sm:items-center">
    <AlertTriangle class="hidden h-5 w-5 shrink-0 text-warning-400 sm:block" aria-hidden="true" />
    <p class="min-w-0 flex-1 text-slate-200">{{ $t('dashboard.unavailable.title', { sections: names }) }}</p>
    <button type="button" class="btn btn-secondary tap shrink-0" @click="$emit('retry')">
      <RefreshCw class="h-3.5 w-3.5" aria-hidden="true" />
      {{ $t('common.retry') }}
    </button>
  </div>
</template>
