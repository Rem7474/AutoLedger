import { describe, expect, it } from 'vitest'
import { buildComparisonQuery, parseComparisonRoute } from './comparisonRoute'

describe('parseComparisonRoute', () => {
  it('defaults to list when query is empty or invalid', () => {
    expect(parseComparisonRoute({})).toEqual({ view: 'list', id: null, ids: [] })
    expect(parseComparisonRoute({ view: 'unknown' })).toEqual({ view: 'list', id: null, ids: [] })
  })

  it('parses edit with or without id', () => {
    expect(parseComparisonRoute({ view: 'edit' })).toEqual({ view: 'edit', id: null, ids: [] })
    expect(parseComparisonRoute({ view: 'edit', id: 'sc-1' })).toEqual({ view: 'edit', id: 'sc-1', ids: [] })
  })

  it('requires id for result and falls back to list without it', () => {
    expect(parseComparisonRoute({ view: 'result', id: 'sc-2' })).toEqual({ view: 'result', id: 'sc-2', ids: [] })
    expect(parseComparisonRoute({ view: 'result' })).toEqual({ view: 'list', id: null, ids: [] })
  })

  it('requires at least two ids for compare', () => {
    expect(parseComparisonRoute({ view: 'compare', ids: 'a,b' })).toEqual({ view: 'compare', id: null, ids: ['a', 'b'] })
    expect(parseComparisonRoute({ view: 'compare', ids: 'only-one' })).toEqual({ view: 'list', id: null, ids: [] })
  })
})

describe('buildComparisonQuery', () => {
  it('returns empty object for list', () => {
    expect(buildComparisonQuery({ view: 'list' })).toEqual({})
  })

  it('serializes edit, result, and compare views', () => {
    expect(buildComparisonQuery({ view: 'edit' })).toEqual({ view: 'edit' })
    expect(buildComparisonQuery({ view: 'edit', id: 'sc-1' })).toEqual({ view: 'edit', id: 'sc-1' })
    expect(buildComparisonQuery({ view: 'result', id: 'sc-2' })).toEqual({ view: 'result', id: 'sc-2' })
    expect(buildComparisonQuery({ view: 'compare', ids: ['a', 'b'] })).toEqual({ view: 'compare', ids: 'a,b' })
  })

  it('returns empty object when required params are missing', () => {
    expect(buildComparisonQuery({ view: 'result' })).toEqual({})
    expect(buildComparisonQuery({ view: 'compare', ids: ['a'] })).toEqual({})
  })
})
