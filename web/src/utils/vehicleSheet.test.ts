import { describe, expect, it } from 'vitest'
import { vehicleSheetGroups, type VehicleSheetInput } from './vehicleSheet'

const base: VehicleSheetInput = { charges: true, refuels: false, isOwner: true, canEdit: true, hasTco: true, vehicleCount: 2 }

describe('vehicle sheet groups', () => {
  it('puts the comparison simulator in possession, not in follow-up or settings', () => {
    const g = vehicleSheetGroups(base)
    expect(g.ownership).toContain('comparison')
    expect(g.follow).not.toContain('comparison')
    expect(g.settings).not.toContain('comparison')
  })

  it('lays out an electric vehicle owner without energy/TCO duplicates', () => {
    expect(vehicleSheetGroups(base)).toEqual({
      follow: ['maintenance', 'tires', 'readings'],
      ownership: ['battery', 'resale', 'lease', 'contract', 'comparison'],
      settings: ['dataSources', 'sharing', 'modules', 'edit', 'manage'],
    })
  })

  it('a combustion vehicle has no battery entry', () => {
    const g = vehicleSheetGroups({ ...base, charges: false, refuels: true })
    expect(g.ownership).not.toContain('battery')
  })

  it('a member sees neither the contract nor the edit line', () => {
    const g = vehicleSheetGroups({ ...base, isOwner: false, hasTco: false })
    expect(g.ownership).not.toContain('contract')
    expect(g.settings).not.toContain('edit')
    expect(g.settings).toContain('sharing')
    expect(g.settings).toContain('modules')
  })

  it('someone who only reads the vehicle does not choose its modules', () => {
    expect(vehicleSheetGroups({ ...base, isOwner: false, canEdit: false }).settings).not.toContain('modules')
  })

  it('always keeps the vehicle manager accessible even for a single vehicle', () => {
    expect(vehicleSheetGroups({ ...base, vehicleCount: 1 }).settings).toContain('manage')
  })

  it('hides optional modules disabled for the vehicle', () => {
    const g = vehicleSheetGroups({ ...base, disabledModules: ['tires', 'comparison'] })
    expect(g.follow).not.toContain('tires')
    expect(g.ownership).not.toContain('comparison')
    expect(g.settings).toContain('modules')
  })
})
