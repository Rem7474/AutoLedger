export type ComparisonViewMode = 'list' | 'edit' | 'result' | 'compare'

export interface ComparisonRouteState {
  view: ComparisonViewMode
  id: string | null
  ids: string[]
}

const VALID_VIEWS = new Set<ComparisonViewMode>(['list', 'edit', 'result', 'compare'])

function firstString(value: unknown): string {
  if (Array.isArray(value)) return typeof value[0] === 'string' ? value[0].trim() : ''
  return typeof value === 'string' ? value.trim() : ''
}

/** Parses URL query parameters into a normalized comparison view state. */
export function parseComparisonRoute(query: Record<string, unknown>): ComparisonRouteState {
  const rawView = firstString(query.view) as ComparisonViewMode
  const view: ComparisonViewMode = VALID_VIEWS.has(rawView) ? rawView : 'list'
  const id = firstString(query.id) || null
  const ids = firstString(query.ids)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)

  if (view === 'result' && !id) return { view: 'list', id: null, ids: [] }
  if (view === 'compare' && ids.length < 2) return { view: 'list', id: null, ids: [] }
  return { view, id: view === 'edit' || view === 'result' ? id : null, ids: view === 'compare' ? ids : [] }
}

/** Builds clean URL query parameters for a comparison view state (empty for the default list). */
export function buildComparisonQuery(state: Partial<ComparisonRouteState>): Record<string, string> {
  const view = state.view ?? 'list'
  if (view === 'list') return {}
  if (view === 'edit') return state.id ? { view: 'edit', id: state.id } : { view: 'edit' }
  if (view === 'result' && state.id) return { view: 'result', id: state.id }
  if (view === 'compare' && state.ids && state.ids.length >= 2) return { view: 'compare', ids: state.ids.join(',') }
  return {}
}
