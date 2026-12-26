import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearSavedReads, isSavedEndpoint, readSaved, saveRead, setSavedReadsAccount } from './savedReads'

// The part of the Cache API the module uses: entries in the order they were written
function fakeCaches() {
  const stores = new Map<string, Map<string, Response>>()
  return {
    open: async (name: string) => {
      const entries = stores.get(name) ?? new Map<string, Response>()
      stores.set(name, entries)
      return {
        put: async (key: string, res: Response) => {
          entries.delete(key)
          entries.set(key, res)
        },
        match: async (key: string) => entries.get(key)?.clone(),
        keys: async () => [...entries.keys()],
        delete: async (key: string) => entries.delete(key),
      }
    },
    delete: async (name: string) => stores.delete(name),
  }
}

beforeEach(() => {
  vi.stubGlobal('caches', fakeCaches())
  setSavedReadsAccount('anna')
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('saved reads', () => {
  it('keeps what the pages show and nothing private', () => {
    for (const e of ['/vehicles', '/fleet/summary', '/vehicles/v1/tco', '/vehicles/v1/drives?page=1', '/vehicles/v1/carpools/summary?year=2026']) expect(isSavedEndpoint(e), e).toBe(true)
    for (const e of ['/auth/me', '/auth/tokens', '/vehicles/v1/webhook', '/vehicles/v1/members', '/vehicles/v1/documents/d1', '/vehicles/v1/drives/d1', '/vehicles/v1/export?format=csv']) expect(isSavedEndpoint(e), e).toBe(false)
  })

  it('gives back the last answer with its date, to its account only', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1234)
    await saveRead('anna', '/vehicles', [{ id: 'v1' }])
    expect(await readSaved('anna', '/vehicles')).toEqual({ data: [{ id: 'v1' }], savedAt: 1234 })
    expect(await readSaved('ben', '/vehicles')).toBeNull()
    expect(await readSaved(null, '/vehicles')).toBeNull()
  })

  it('ignores an answer that arrives after the account changed, and forgets everything on demand', async () => {
    await saveRead('anna', '/vehicles', 1)
    setSavedReadsAccount('ben')
    await saveRead('anna', '/fleet/summary', 2)
    expect(await readSaved('anna', '/fleet/summary')).toBeNull()
    await clearSavedReads()
    expect(await readSaved('anna', '/vehicles')).toBeNull()
  })

  it('drops the oldest answers past the limit', async () => {
    for (let page = 0; page <= 150; page++) await saveRead('anna', `/vehicles/v1/drives?page=${page}`, page)
    expect(await readSaved('anna', '/vehicles/v1/drives?page=0')).toBeNull()
    expect((await readSaved('anna', '/vehicles/v1/drives?page=150'))?.data).toBe(150)
  })

  it('never breaks a page when the storage is missing or refuses', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.stubGlobal('caches', { open: async () => { throw new Error('quota') }, delete: async () => { throw new Error('blocked') } })
    await saveRead('anna', '/vehicles', 1)
    expect(await readSaved('anna', '/vehicles')).toBeNull()
    await clearSavedReads()
    vi.stubGlobal('caches', undefined)
    await saveRead('anna', '/vehicles', 1)
    expect(await readSaved('anna', '/vehicles')).toBeNull()
    await clearSavedReads()
  })
})
