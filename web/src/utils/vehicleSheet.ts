import type { OptionalModule } from '@/utils/vehicleModules'

// Which entries the vehicle hub shows, in its three groups. Energy/consumption and full TCO totals
// live in their dedicated destinations (/energy and /costs?tab=ANALYSIS), keeping the vehicle hub
// focused on mechanical follow-up, ownership/resale, and vehicle settings.
export type VehicleSheetGroup = 'follow' | 'ownership' | 'settings'

export type VehicleSheetEntry =
  | 'maintenance' | 'tires' | 'readings'
  | 'battery' | 'resale' | 'lease' | 'contract' | 'comparison'
  | 'dataSources' | 'sharing' | 'modules' | 'edit' | 'manage'

export interface VehicleSheetInput {
  charges: boolean
  refuels: boolean
  isOwner: boolean
  canEdit: boolean
  hasTco: boolean
  vehicleCount: number
  disabledModules?: readonly OptionalModule[]
}

export function vehicleSheetGroups(i: VehicleSheetInput): Record<VehicleSheetGroup, VehicleSheetEntry[]> {
  const disabled = new Set(i.disabledModules ?? [])

  const follow: VehicleSheetEntry[] = ['maintenance']
  if (!disabled.has('tires')) follow.push('tires')
  follow.push('readings')

  const ownership: VehicleSheetEntry[] = []
  if (i.charges) ownership.push('battery')
  ownership.push('resale', 'lease')
  if (i.isOwner) ownership.push('contract')
  if (!disabled.has('comparison')) ownership.push('comparison')

  const settings: VehicleSheetEntry[] = ['dataSources', 'sharing']
  if (i.canEdit) settings.push('modules')
  if (i.isOwner) settings.push('edit')
  settings.push('manage')

  return { follow, ownership, settings }
}
