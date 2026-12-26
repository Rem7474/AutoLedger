import type { Component } from 'vue'
import { Bell, Car, Disc, Garage, Gauge, LayoutDashboard, Navigation as NavIcon, Receipt, Scale, Zap } from '@/icons'
import type { OptionalModule } from '@/utils/vehicleModules'

/**
 * A main destination of the app. The bottom bar of a phone and the sidebar of a desktop are both drawn from this list;
 * the other pages are reached from these destinations (the vehicle hub, the garage, the account menu).
 */
export interface NavDestination {
  name: string
  labelKey: string
  /** A shorter label for the bottom bar, when the sidebar one is longer. */
  mobileLabelKey?: string
  path: string
  icon: Component
  /** The pages that keep this destination lit, besides the one of the same name. */
  pages: string[]
  /** Present only for a vehicle that has (`drives`) or lacks (`no-drives`) the `drives` capability. */
  when?: 'drives' | 'no-drives'
}

/**
 * The five top-level destinations, in order:
 * Home -> Drives -> Energy -> Costs -> Vehicle.
 * Energy is a first-class destination on both desktop and mobile so consumption, charges/fill-ups,
 * tariffs and places are always one tap away.
 */
export const NAV_DESTINATIONS: NavDestination[] = [
  { name: 'dashboard', labelKey: 'shell.nav.dashboard', mobileLabelKey: 'shell.nav.home', path: '/', icon: LayoutDashboard, pages: ['dashboard'] },
  { name: 'drives', labelKey: 'shell.nav.drives', path: '/drives', icon: NavIcon, pages: ['drives'], when: 'drives' },
  { name: 'energy', labelKey: 'shell.nav.energy', path: '/energy', icon: Zap, pages: ['energy'] },
  { name: 'costs', labelKey: 'shell.nav.expenses', path: '/costs', icon: Receipt, pages: ['costs'] },
  {
    name: 'vehicle',
    labelKey: 'shell.nav.vehicle',
    path: '/vehicle',
    icon: Car,
    pages: ['vehicle', 'odometer', 'tires', 'comparison', 'maintenance', 'vehicles'],
  },
]

/** The garage (every vehicle, and where one is added): a secondary entry of the sidebar, always shown. */
export const GARAGE_DESTINATION: NavDestination = {
  name: 'vehicles',
  labelKey: 'shell.nav.vehicles',
  path: '/vehicles',
  icon: Garage,
  pages: ['vehicles'],
}

/** The destinations of a vehicle, according to whether it has the `drives` capability. */
export function navDestinations(hasDrives: boolean): NavDestination[] {
  return NAV_DESTINATIONS.filter((d) => !d.when || (d.when === 'drives') === hasDrives)
}

/** The destination a page belongs to, or undefined for a page outside the main destinations (the account page). */
export function activeDestination(destinations: NavDestination[], routeName: unknown): string | undefined {
  const exact = destinations.find((d) => d.name === routeName)
  return (exact ?? destinations.find((d) => d.pages.includes(String(routeName))))?.name
}

/**
 * The entry lit in the sidebar: the garage when its page is open (a page lights one entry only), otherwise the
 * destination the page belongs to.
 */
export function activeSidebarEntry(destinations: NavDestination[], routeName: unknown): string | undefined {
  return routeName === GARAGE_DESTINATION.name ? GARAGE_DESTINATION.name : activeDestination(destinations, routeName)
}

export interface VehicleShortcut {
  name: string
  labelKey: string
  path: string
  icon: Component
}

/**
 * Direct desktop sidebar sub-links under the Vehicle destination: saves a click for mechanical and
 * vehicle-level screens (maintenance, tires, odometer, comparison).
 */
export function vehicleSidebarShortcuts(opts: {
  drives?: boolean
  charges?: boolean
  refuels?: boolean
  disabledModules?: readonly OptionalModule[]
}): VehicleShortcut[] {
  const disabled = new Set(opts.disabledModules ?? [])
  const list: VehicleShortcut[] = [
    { name: 'maintenance', labelKey: 'shell.nav.maintenance', path: '/maintenance', icon: Bell },
  ]
  if (!disabled.has('tires')) {
    list.push({ name: 'tires', labelKey: 'shell.nav.tires', path: '/tires', icon: Disc })
  }
  list.push({ name: 'odometer', labelKey: 'shell.nav.odometer', path: '/odometer', icon: Gauge })
  if (!disabled.has('comparison')) {
    list.push({ name: 'comparison', labelKey: 'shell.nav.comparison', path: '/comparison', icon: Scale })
  }
  return list
}
