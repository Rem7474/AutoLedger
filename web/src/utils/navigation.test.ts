import { describe, expect, it } from 'vitest'
import { activeDestination, activeSidebarEntry, GARAGE_DESTINATION, NAV_DESTINATIONS, navDestinations, vehicleSidebarShortcuts } from './navigation'

describe('navDestinations', () => {
  it('lists five top-level destinations when the vehicle has drives, and four without drives', () => {
    expect(navDestinations(true).map((d) => d.name)).toEqual(['dashboard', 'drives', 'energy', 'costs', 'vehicle'])
    expect(navDestinations(false).map((d) => d.name)).toEqual(['dashboard', 'energy', 'costs', 'vehicle'])
  })

  it('keeps every destination and the garage on a distinct path', () => {
    const paths = [...NAV_DESTINATIONS, GARAGE_DESTINATION].map((d) => d.path)
    expect(new Set(paths).size).toBe(paths.length)
  })
})

describe('activeDestination', () => {
  const withDrives = navDestinations(true)

  it('lights the destination a page belongs to', () => {
    expect(activeDestination(withDrives, 'dashboard')).toBe('dashboard')
    expect(activeDestination(withDrives, 'drives')).toBe('drives')
    expect(activeDestination(withDrives, 'energy')).toBe('energy')
    expect(activeDestination(withDrives, 'costs')).toBe('costs')
  })

  it('lights the vehicle for every page reached from its hub, maintenance included', () => {
    for (const page of ['odometer', 'tires', 'comparison', 'maintenance', 'vehicles']) {
      expect(activeDestination(withDrives, page), page).toBe('vehicle')
    }
  })

  it('lights nothing for a page outside the main destinations (the account page)', () => {
    expect(activeDestination(withDrives, 'account')).toBeUndefined()
    expect(activeDestination(withDrives, undefined)).toBeUndefined()
  })
})

describe('activeSidebarEntry', () => {
  it('lights the garage alone on its page, and the destination elsewhere', () => {
    const d = navDestinations(true)
    expect(activeSidebarEntry(d, 'vehicles')).toBe('vehicles')
    expect(activeSidebarEntry(d, 'tires')).toBe('vehicle')
    expect(activeSidebarEntry(d, 'account')).toBeUndefined()
  })
})

describe('vehicleSidebarShortcuts', () => {
  it('lists maintenance, tires, odometer, and comparison under Vehicle', () => {
    expect(vehicleSidebarShortcuts({ drives: true, charges: true, refuels: false }).map((s) => s.name)).toEqual([
      'maintenance',
      'tires',
      'odometer',
      'comparison',
    ])
  })

  it('omits disabled optional modules', () => {
    expect(
      vehicleSidebarShortcuts({ drives: true, charges: true, refuels: false, disabledModules: ['tires', 'comparison'] }).map((s) => s.name),
    ).toEqual(['maintenance', 'odometer'])
  })
})
