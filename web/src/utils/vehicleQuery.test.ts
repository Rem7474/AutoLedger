import { describe, expect, it } from 'vitest'
import { resolveQueryVehicleId, vehicleIdFromQuery } from './vehicleQuery'

describe('vehicleIdFromQuery', () => {
  it('reads a trimmed string or first array element', () => {
    expect(vehicleIdFromQuery('v1')).toBe('v1')
    expect(vehicleIdFromQuery('  v2  ')).toBe('v2')
    expect(vehicleIdFromQuery(['v3', 'v4'])).toBe('v3')
  })

  it('returns null for missing or blank values', () => {
    expect(vehicleIdFromQuery(undefined)).toBeNull()
    expect(vehicleIdFromQuery(null)).toBeNull()
    expect(vehicleIdFromQuery('')).toBeNull()
    expect(vehicleIdFromQuery('   ')).toBeNull()
    expect(vehicleIdFromQuery([])).toBeNull()
  })
})

describe('resolveQueryVehicleId', () => {
  const vehicles = [{ id: 'v1' }, { id: 'v2' }]

  it('returns the id when it belongs to the user vehicles', () => {
    expect(resolveQueryVehicleId('v2', vehicles)).toBe('v2')
  })

  it('returns null when the id is unknown or absent', () => {
    expect(resolveQueryVehicleId('unknown', vehicles)).toBeNull()
    expect(resolveQueryVehicleId(undefined, vehicles)).toBeNull()
  })
})
