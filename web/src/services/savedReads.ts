// The last answers of the pages, kept on the device for the times the server cannot be reached. They belong to one
// account: signing out, or signing in with another account, drops them. The service worker leaves this cache alone.
const CACHE = 'saved-reads'
const SAVED_AT = 'x-saved-at'
const MAX_ENTRIES = 150

// What the pages show. Documents, exports, members, tokens and webhooks are never kept.
const VEHICLE_READS =
  'battery-health|carpools|carpools/summary|charges|charging-place-stats|charging-places|cost-entries|cost-history|dashboard|drives|energy-stats|expenses|fuel-logs|hybrid-share|maintenance|odometer-checkpoints|ownership|reminders|sheet|tco|tires|toll-invoices|trip-groups'
const SAVED_ENDPOINTS = new RegExp(String.raw`^/(vehicles|fleet/summary|vehicles/[^/?]+/(${VEHICLE_READS}))(\?|$)`)

let account: string | null = null

export const setSavedReadsAccount = (id: string | null) => {
  account = id
}
export const savedReadsAccount = () => account
export const isSavedEndpoint = (endpoint: string) => SAVED_ENDPOINTS.test(endpoint)

const keyOf = (owner: string, endpoint: string) => `/saved-reads/${encodeURIComponent(owner)}${endpoint}`

/** Keeps an answer for `owner`, the account the request was made for; a storage failure only loses the offline copy. */
export async function saveRead(owner: string | null, endpoint: string, data: unknown): Promise<void> {
  if (!owner || owner !== account || typeof caches === 'undefined') return
  try {
    const cache = await caches.open(CACHE)
    await cache.put(keyOf(owner, endpoint), new Response(JSON.stringify(data), { headers: { [SAVED_AT]: String(Date.now()) } }))
    const keys = await cache.keys()
    await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_ENTRIES)).map((key) => cache.delete(key)))
    // Signed out meanwhile: the copy must not outlive the session
    if (owner !== account) await clearSavedReads()
  } catch (err) {
    console.warn('Failed to keep an offline copy', err)
  }
}

export async function readSaved(owner: string | null, endpoint: string): Promise<{ data: unknown; savedAt: number } | null> {
  if (!owner || typeof caches === 'undefined') return null
  try {
    const found = await (await caches.open(CACHE)).match(keyOf(owner, endpoint))
    return found ? { data: await found.json(), savedAt: Number(found.headers.get(SAVED_AT)) } : null
  } catch {
    return null
  }
}

export async function clearSavedReads(): Promise<void> {
  if (typeof caches === 'undefined') return
  try {
    await caches.delete(CACHE)
  } catch (err) {
    console.warn('Failed to drop the offline copies', err)
  }
}
