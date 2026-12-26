export type OptionalModule = 'tires' | 'carpools' | 'comparison'
export const OPTIONAL_MODULES: OptionalModule[] = ['tires', 'carpools', 'comparison']

type VehicleLike = { disabled_modules?: string[] | null } | null | undefined

const known = (list: unknown): OptionalModule[] =>
  Array.isArray(list) ? OPTIONAL_MODULES.filter((m) => list.includes(m)) : []

/** The optional modules hidden for a vehicle; every module is shown by default. */
export const disabledModulesOf = (vehicle: VehicleLike): OptionalModule[] => known(vehicle?.disabled_modules)

export const isModuleEnabled = (vehicle: VehicleLike, mod: OptionalModule) => !disabledModulesOf(vehicle).includes(mod)

/** The hidden modules once `mod` is shown or hidden. */
export function withModule(disabled: readonly OptionalModule[], mod: OptionalModule, enabled: boolean): OptionalModule[] {
  return OPTIONAL_MODULES.filter((m) => (m === mod ? !enabled : disabled.includes(m)))
}

/** The choices a browser kept for itself, per vehicle, before they were recorded with the vehicle. */
export const BROWSER_MODULES_KEY = 'autoledger_disabled_modules'

/** Reads them; anything unreadable counts as no choice. */
export function browserModules(raw: string | null): Record<string, OptionalModule[]> {
  let parsed: unknown = null
  try {
    parsed = JSON.parse(raw ?? 'null')
  } catch {
    // Not ours to repair: the vehicle keeps its own setting
  }
  if (!parsed || typeof parsed !== 'object') return {}
  return Object.fromEntries(
    Object.entries(parsed)
      .map(([id, list]) => [id, known(list)] as const)
      .filter(([, list]) => list.length > 0),
  )
}

/** Those to record: the vehicles the person may edit and nobody has set yet. */
export function modulesToRecord(kept: Record<string, OptionalModule[]>, vehicles: { id: string; capabilities?: { write?: boolean } | null; disabled_modules?: string[] | null }[]) {
  return vehicles
    .filter((v) => kept[v.id] && v.capabilities?.write && disabledModulesOf(v).length === 0)
    .map((v) => ({ id: v.id, modules: kept[v.id] }))
}
