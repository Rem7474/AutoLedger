/** Extracts a single vehicle ID from the `v` route query parameter, or null when absent/empty. */
export function vehicleIdFromQuery(raw: unknown): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed ? trimmed : null
}

/** Resolves the requested vehicle ID against the user's known vehicles, returning null if unknown. */
export function resolveQueryVehicleId(raw: unknown, vehicles: readonly { id: string }[]): string | null {
  const id = vehicleIdFromQuery(raw)
  if (!id) return null
  return vehicles.some((v) => v.id === id) ? id : null
}
