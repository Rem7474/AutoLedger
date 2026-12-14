import type { LocationQuery, LocationQueryRaw } from 'vue-router'

export type CostsTab = 'JOURNAL' | 'ANALYSIS' | 'DOCUMENTS'

/** The tab named by the `tab` query parameter; anything else is the journal. */
export function parseCostsTab(value: unknown): CostsTab {
  const raw = Array.isArray(value) ? value[0] : value
  if (raw === 'ANALYSIS' || raw === 'DOCUMENTS') return raw
  return 'JOURNAL'
}

/** The query with the tab set (`?tab=ANALYSIS` / `?tab=DOCUMENTS`) or, for the journal, without it, keeping other parameters. */
export function costsTabQuery(query: LocationQuery, tab: CostsTab): LocationQueryRaw {
  const { tab: _previous, ...rest } = query
  return tab === 'JOURNAL' ? rest : { ...rest, tab }
}
