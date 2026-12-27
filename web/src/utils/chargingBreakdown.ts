import type { ChargeClass } from '@/components/dashboard/energyStats'

// The energy of a vehicle split by charging speed, as rows of figures.
export interface BreakdownRow {
  key: string
  label: string
  color: string
  kwh: number
  /** Share of the energy shown, 0..100. */
  sharePct: number
  /** Null when no session of the row has a cost. */
  pricePerKwh: number | null
  /** Sessions left out of the price because they have no cost. */
  unknownSessions: number
}

export const SPEED_COLOR: Record<'AC' | 'DC', string> = { AC: '#38bdf8', DC: '#f59e0b' }

export function speedBreakdownRows(classes: ChargeClass[], label: (c: ChargeClass['class']) => string): BreakdownRow[] {
  const total = classes.reduce((sum, c) => sum + c.kwh_added, 0)
  return classes
    .filter((c) => c.kwh_added > 0)
    .map((c) => ({
      key: c.class,
      label: label(c.class),
      color: SPEED_COLOR[c.class as 'AC' | 'DC'] ?? '#94a3b8',
      kwh: c.kwh_added,
      sharePct: total > 0 ? (c.kwh_added / total) * 100 : 0,
      pricePerKwh: c.price_per_kwh ?? null,
      unknownSessions: c.sessions_without_cost,
    }))
}
