import { describe, expect, it } from 'vitest'
import { dayBeforeIso, defaultCategoryForFilter, isRecurringEnded, recurringForFilter } from './recurringExpenses'

describe('recurringExpenses', () => {
  it('computes the calendar day before an ISO date across month and year boundaries', () => {
    expect(dayBeforeIso('2026-01-01')).toBe('2025-12-31')
    expect(dayBeforeIso('2026-03-01')).toBe('2026-02-28')
    expect(dayBeforeIso('2024-03-01')).toBe('2024-02-29')
  })

  it('maps filter chips to MaintenanceModal default categories', () => {
    expect(defaultCategoryForFilter('insurance')).toBe('INSURANCE')
    expect(defaultCategoryForFilter('other')).toBe('OTHER')
    expect(defaultCategoryForFilter('financing')).toBe('FINANCING')
    expect(defaultCategoryForFilter('maintenance')).toBe('MAINTENANCE')
    expect(defaultCategoryForFilter('all')).toBe('MAINTENANCE')
  })

  it('filters recurring expenses by theme and orders active contracts before ended ones', () => {
    const list = [
      { id: '1', is_recurring: true, category: 'INSURANCE', date: '2024-01-01', recurrence_end_date: '2025-12-31' },
      { id: '2', is_recurring: true, category: 'INSURANCE', date: '2026-01-01', recurrence_end_date: null },
      { id: '3', is_recurring: true, category: 'SUBSCRIPTION', date: '2025-06-01', recurrence_end_date: null },
      { id: '4', is_recurring: false, category: 'INSURANCE', date: '2026-02-01', recurrence_end_date: null },
    ]
    expect(recurringForFilter(list, 'insurance', '2026-06-01').map((x) => x.id)).toEqual(['2', '1'])
    expect(recurringForFilter(list, 'other', '2026-06-01').map((x) => x.id)).toEqual(['3'])
    expect(recurringForFilter(list, 'all', '2026-06-01').map((x) => x.id)).toEqual(['2', '3', '1'])
    expect(recurringForFilter(list, 'energy', '2026-06-01')).toEqual([])
    expect(recurringForFilter(list, 'tolls', '2026-06-01')).toEqual([])
    expect(isRecurringEnded(list[0], '2026-06-01')).toBe(true)
    expect(isRecurringEnded(list[1], '2026-06-01')).toBe(false)
  })
})
