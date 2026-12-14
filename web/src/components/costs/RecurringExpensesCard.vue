<script setup lang="ts">
import { RefreshCw, ChevronRight } from '@/icons'
import { formatAmount } from '@/currency'
import { formatDate } from '@/utils/expenses'
import { isRecurringEnded } from '@/utils/recurringExpenses'
import { t } from '@/i18n'

defineProps<{
  items: any[]
  currency: string
  canEdit: boolean
}>()
const emit = defineEmits<{ edit: [expense: any] }>()

function frequencyLabel(months: number | null | undefined): string {
  const n = Number(months) || 1
  if (n === 1) return t('costs.recurringCard.monthly')
  if (n === 12) return t('costs.recurringCard.yearly')
  return t('costs.recurringCard.everyNMonths', { count: n })
}
</script>

<template>
  <section v-if="items.length" class="card p-4 space-y-2.5" data-testid="recurring-expenses-card">
    <header class="flex items-center justify-between gap-2">
      <h2 class="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
        <RefreshCw class="size-3.5 text-slate-400" aria-hidden="true" />
        {{ $t('costs.recurringCard.title') }}
      </h2>
      <span class="text-xs text-slate-500">{{ items.length }}</span>
    </header>
    <ul class="divide-y divide-slate-800/80">
      <li v-for="item in items" :key="item.id">
        <button
          type="button"
          :disabled="!canEdit"
          class="flex w-full items-center justify-between gap-3 py-2.5 text-left transition-colors hover:text-white disabled:cursor-default"
          :class="isRecurringEnded(item) ? 'opacity-60' : ''"
          @click="canEdit && emit('edit', item)"
        >
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm font-semibold text-white">{{ item.description }}</span>
            <span class="block text-xs text-slate-400">
              {{ frequencyLabel(item.recurrence_interval_months) }}
              · {{ $t('costs.recurringCard.since', { date: formatDate(item.date) }) }}
              <template v-if="item.recurrence_end_date">
                · {{ $t('costs.recurringCard.until', { date: formatDate(item.recurrence_end_date) }) }}
              </template>
            </span>
          </span>
          <span class="flex shrink-0 items-center gap-1.5">
            <span class="text-sm font-bold tabular-nums text-white">{{ formatAmount(Number(item.amount), currency) }}</span>
            <ChevronRight v-if="canEdit" class="size-4 text-slate-500" aria-hidden="true" />
          </span>
        </button>
      </li>
    </ul>
  </section>
</template>
