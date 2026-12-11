import { defineStore } from 'pinia'
import { ref } from 'vue'

export type OptionalModule = 'tires' | 'carpools' | 'comparison'
export const OPTIONAL_MODULES: OptionalModule[] = ['tires', 'carpools', 'comparison']

const PRO_PERSO_KEY = 'teslacost_pro_perso'
const DISABLED_MODULES_KEY = 'autoledger_disabled_modules'

const storage = () => (typeof localStorage === 'undefined' ? null : localStorage)

function loadDisabledModules(): Record<string, OptionalModule[]> {
  try {
    const raw = storage()?.getItem(DISABLED_MODULES_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return {}
    const out: Record<string, OptionalModule[]> = {}
    for (const [vid, list] of Object.entries(parsed)) {
      if (Array.isArray(list)) {
        out[vid] = list.filter((m): m is OptionalModule => OPTIONAL_MODULES.includes(m as OptionalModule))
      }
    }
    return out
  } catch {
    return {}
  }
}

// Display preferences of the person using this browser (like the language), not data of the vehicle.
export const usePreferencesStore = defineStore('preferences', () => {
  // Work / personal classification of drives; on by default
  const proPersoEnabled = ref(storage()?.getItem(PRO_PERSO_KEY) !== 'false')
  // Optional modules hidden per vehicle; all modules are enabled by default
  const disabledModulesByVehicle = ref<Record<string, OptionalModule[]>>(loadDisabledModules())

  function setProPersoEnabled(enabled: boolean) {
    proPersoEnabled.value = enabled
    storage()?.setItem(PRO_PERSO_KEY, String(enabled))
  }

  function disabledModulesFor(vehicleId: string | undefined): OptionalModule[] {
    if (!vehicleId) return []
    return disabledModulesByVehicle.value[vehicleId] ?? []
  }

  function isModuleEnabled(vehicleId: string | undefined, mod: OptionalModule): boolean {
    if (!vehicleId) return true
    return !disabledModulesFor(vehicleId).includes(mod)
  }

  function setModuleEnabled(vehicleId: string, mod: OptionalModule, enabled: boolean) {
    const current = new Set(disabledModulesFor(vehicleId))
    if (enabled) current.delete(mod)
    else current.add(mod)
    const next = { ...disabledModulesByVehicle.value }
    if (current.size === 0) delete next[vehicleId]
    else next[vehicleId] = [...current]
    disabledModulesByVehicle.value = next
    storage()?.setItem(DISABLED_MODULES_KEY, JSON.stringify(next))
  }

  return { proPersoEnabled, setProPersoEnabled, disabledModulesFor, isModuleEnabled, setModuleEnabled }
})
