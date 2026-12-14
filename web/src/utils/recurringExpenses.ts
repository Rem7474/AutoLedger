import type { CostFilterKey } from '@/utils/costEntries'
import { todayIso } from '@/utils/dates'

/** Returns YYYY-MM-DD for the calendar day immediately preceding an ISO date string. */
export function dayBeforeIso(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate.trim())
  if (!m) return isoDate
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

const FILTER_CATEGORIES: Partial<Record<CostFilterKey, Set<string>>> = {
  insurance: new Set(['INSURANCE']),
  maintenance: new Set(['MAINTENANCE', 'REPAIR']),
  financing: new Set(['FINANCING']),
  other: new Set(['OTHER', 'SUBSCRIPTION', 'TAX', 'ACCESSORY']),
}

/** Default MaintenanceModal category matching the active CostsView filter chip. */
export function defaultCategoryForFilter(filter: CostFilterKey): string {
  switch (filter) {
    case 'insurance':
      return 'INSURANCE'
    case 'financing':
      return 'FINANCING'
    case 'other':
      return 'OTHER'
    default:
      return 'MAINTENANCE'
  }
}

/** True when a recurring expense has an end date strictly before today. */
export function isRecurringEnded(expense: { recurrence_end_date?: string | null }, today = todayIso()): boolean {
  if (!expense.recurrence_end_date) return false
  return String(expense.recurrence_end_date).slice(0, 10) < today
}

/** Filters recurring maintenance expenses for the active CostsView chip, active ones first. */
export function recurringForFilter<T extends { is_recurring?: boolean; category?: string; date?: string; recurrence_end_date?: string | null }>(
  expenses: readonly T[],
  filter: CostFilterKey,
  today = todayIso(),
): T[] {
  if (filter === 'energy' || filter === 'tolls') return []
  const allowed = FILTER_CATEGORIES[filter]
  return expenses
    .filter((e) => e.is_recurring && (!allowed || allowed.has(String(e.category ?? '').toUpperCase())))
    .sort((a, b) => {
      const aEnded = isRecurringEnded(a, today) ? 1 : 0
      const bEnded = isRecurringEnded(b, today) ? 1 : 0
      if (aEnded !== bEnded) return aEnded - bEnded
      return String(b.date ?? '').localeCompare(String(a.date ?? ''))
    })
}
