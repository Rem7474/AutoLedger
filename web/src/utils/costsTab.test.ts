import { describe, expect, it } from 'vitest'
import { costsTabQuery, parseCostsTab } from './costsTab'

describe('costs tab', () => {
  it('reads analysis and documents tabs from the address and falls back to the journal', () => {
    expect(parseCostsTab('ANALYSIS')).toBe('ANALYSIS')
    expect(parseCostsTab('DOCUMENTS')).toBe('DOCUMENTS')
    expect(parseCostsTab(['ANALYSIS', 'x'])).toBe('ANALYSIS')
    expect(parseCostsTab(['DOCUMENTS', 'x'])).toBe('DOCUMENTS')
    expect(parseCostsTab(undefined)).toBe('JOURNAL')
    expect(parseCostsTab('nope')).toBe('JOURNAL')
  })

  it('writes non-journal tabs and drops the parameter for the journal, keeping the theme and the period', () => {
    const analysis = { theme: 'energy', period: '3M', tab: 'ANALYSIS' }
    const docs = { theme: 'energy', period: '3M', tab: 'DOCUMENTS' }
    expect(costsTabQuery({ theme: 'energy', period: '3M' }, 'ANALYSIS')).toEqual(analysis)
    expect(costsTabQuery({ theme: 'energy', period: '3M' }, 'DOCUMENTS')).toEqual(docs)
    expect(costsTabQuery(analysis, 'JOURNAL')).toEqual({ theme: 'energy', period: '3M' })
    expect(costsTabQuery(docs, 'JOURNAL')).toEqual({ theme: 'energy', period: '3M' })
  })
})
