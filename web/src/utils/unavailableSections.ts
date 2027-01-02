// The sections the server names as unreadable in the Home and vehicle sheet answers, and which this page shows.
const LABELLED = ['reminders', 'tires', 'ownership', 'tco', 'battery_health', 'resale_value', 'carpools', 'data_alerts', 'driver_shares'] as const
export type SectionName = (typeof LABELLED)[number]

/** The names to tell the user about, in the order of the page; one the page does not show is left out. */
export function unavailableSections(raw: unknown): SectionName[] {
  return Array.isArray(raw) ? LABELLED.filter((name) => raw.includes(name)) : []
}
