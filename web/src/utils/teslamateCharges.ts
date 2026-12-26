import type { Charge, Vehicle } from '@/services/api'
import { chargeOrigin } from './chargeProvenance'

type SyncedCharge = Partial<Charge> & Pick<Charge, 'date'>

/** The synchronisation re-reads the last 30 days (`resyncOverlap`): a cost set in TeslaMate on an older charge is not picked up. */
const RESYNC_WINDOW_MS = 30 * 24 * 3600 * 1000

const GRAFANA_MARGIN_MS = 60_000

/** True while the cost of a charge is still to be completed: unknown, or a 0 of a synchronised charge that nobody
 * confirmed as free (TeslaMate reports a cost it does not know as 0, like a free charge). The server decides
 * (`cost_to_review`); a charge read before the field existed falls back on an unknown cost. */
export function chargeCostToReview(c: Partial<Charge> | null | undefined): boolean {
  if (!c) return false
  if (typeof c.cost_to_review === 'boolean') return c.cost_to_review
  return c.cost === null || c.cost === undefined
}

function isTeslaMateCharge(c: Partial<Charge> | null | undefined): boolean {
  return !!c?.teslamate_charge_id && chargeOrigin(c) === 'TESLAMATE'
}

/** Link to the charge in the TeslaMate Grafana "Charge Details" dashboard (standard TeslaMate dashboard uid),
 * when the vehicle has a Grafana URL configured. The time range is padded so the whole charge is visible. */
export function teslamateChargeUrl(vehicle: Partial<Vehicle> | null | undefined, c: SyncedCharge | null): string | null {
  if (!vehicle?.teslamate_grafana_url || !c || !isTeslaMateCharge(c)) return null
  const start = new Date(c.date).getTime()
  const end = c.end_date ? new Date(c.end_date).getTime() : start
  const params = new URLSearchParams({
    orgId: '1',
    from: String(start - GRAFANA_MARGIN_MS),
    to: String(end + GRAFANA_MARGIN_MS),
    'var-car_id': String(vehicle.teslamate_car_id || 1),
    'var-charging_process_id': String(c.teslamate_charge_id),
  })
  if (vehicle.teslamate_url) params.set('var-base_url', vehicle.teslamate_url)
  return `${vehicle.teslamate_grafana_url}/d/BHhxFeZRz/charge-details?${params.toString()}`
}

/** Link to the page of TeslaMate where the cost of a synchronised charge is set, or null when the cost can only be
 * handled in AutoLedger: no TeslaMate URL on the vehicle, a charge older than the synchronisation window (it is not read
 * again), or a cost already corrected here. Otherwise the cost belongs to TeslaMate: the next synchronisation reads
 * what is typed there, so it is not edited in AutoLedger. */
export function teslamateCostEditUrl(vehicle: Partial<Vehicle> | null | undefined, c: SyncedCharge | null, now: number = Date.now()): string | null {
  if (!vehicle?.teslamate_url || !c || !isTeslaMateCharge(c)) return null
  if (c.cost_source === 'MANUAL') return null
  if (now - new Date(c.date).getTime() > RESYNC_WINDOW_MS) return null
  return `${vehicle.teslamate_url}/charge-cost/${c.teslamate_charge_id}`
}
