import type { LocationQuery, LocationQueryRaw, RouteRecordRaw } from 'vue-router'

interface Target {
  path: string
  query: LocationQueryRaw
}

const tabOf = (query: LocationQuery) => String((Array.isArray(query.tab) ? query.tab[0] : query.tab) ?? '').toUpperCase()

function expensesTarget(tab: string): Target {
  switch (tab) {
    case '':
    case 'TOLLS':
      return { path: '/costs', query: { theme: 'tolls' } }
    case 'DOCUMENTS':
      return { path: '/costs', query: { tab } }
    case 'MAINTENANCE':
      return { path: '/maintenance', query: { tab: 'HISTORY' } }
    case 'REMINDERS':
      return { path: '/maintenance', query: {} }
    case 'CHARGES':
    case 'FUEL':
    case 'EFFICIENCY':
    case 'ESTIMATE':
      return { path: '/energy', query: { tab } }
    default:
      return { path: '/costs', query: {} }
  }
}

function manualTarget(tab: string): Target {
  if (tab === 'ENERGY') return { path: '/energy', query: { tab: 'SETTINGS' } }
  if (tab === 'FUEL') return { path: '/energy', query: { tab: 'HISTORY' } }
  return { path: '/odometer', query: {} }
}

// Addresses that pages had in earlier versions: bookmarks, home screen shortcuts and links sent in messages still name them.
const LEGACY_TARGETS: Record<string, (tab: string) => Target> = {
  '/fleet': () => ({ path: '/', query: { scope: 'all' } }),
  '/carpools': () => ({ path: '/drives', query: { tab: 'CARPOOLS' } }),
  '/consumption': (tab) => ({ path: '/energy', query: tab ? { tab } : {} }),
  '/manual': manualTarget,
  '/expenses': expensesTarget,
}

/** Where a former address goes: the page that shows the same thing, with the rest of the query (`?v=`, `?open=`) kept. */
export function legacyTarget(path: string, query: LocationQuery): Target | null {
  if (!Object.hasOwn(LEGACY_TARGETS, path)) return null
  const { tab: _tab, ...rest } = query
  const target = LEGACY_TARGETS[path](tabOf(query))
  return { path: target.path, query: { ...rest, ...target.query } }
}

/** The redirects of the former addresses, for the router. */
export const legacyRoutes: RouteRecordRaw[] = Object.keys(LEGACY_TARGETS).map((path) => ({
  path,
  redirect: (to) => legacyTarget(path, to.query) ?? '/',
}))
