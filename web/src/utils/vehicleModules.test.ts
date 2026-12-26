import { describe, expect, it } from 'vitest'
import { browserModules, disabledModulesOf, isModuleEnabled, modulesToRecord, withModule } from './vehicleModules'

describe('optional modules of a vehicle', () => {
  it('shows every module of a vehicle that says nothing', () => {
    expect(disabledModulesOf(null)).toEqual([])
    expect(disabledModulesOf({ disabled_modules: null })).toEqual([])
    expect(isModuleEnabled({}, 'tires')).toBe(true)
  })

  it('hides what the vehicle lists and ignores a module it does not know', () => {
    const v = { disabled_modules: ['comparison', 'future'] }
    expect(disabledModulesOf(v)).toEqual(['comparison'])
    expect(isModuleEnabled(v, 'comparison')).toBe(false)
    expect(isModuleEnabled(v, 'carpools')).toBe(true)
  })

  it('adds and removes one module without touching the others', () => {
    expect(withModule(['comparison'], 'tires', false)).toEqual(['tires', 'comparison'])
    expect(withModule(['tires', 'comparison'], 'tires', true)).toEqual(['comparison'])
    expect(withModule(['tires'], 'tires', false)).toEqual(['tires'])
  })
})

describe('choices kept by the browser', () => {
  it('reads the usable ones only', () => {
    expect(browserModules(null)).toEqual({})
    expect(browserModules('{not json')).toEqual({})
    expect(browserModules('"text"')).toEqual({})
    expect(browserModules('{"v1":["tires","unknown"],"v2":[],"v3":"tires"}')).toEqual({ v1: ['tires'] })
  })

  it('records them for an editable vehicle nobody has set', () => {
    const kept = browserModules('{"mine":["tires"],"set":["tires"],"shared":["tires"],"gone":["tires"]}')
    const write = { write: true }
    expect(
      modulesToRecord(kept, [
        { id: 'mine', capabilities: write, disabled_modules: [] },
        { id: 'set', capabilities: write, disabled_modules: ['comparison'] },
        { id: 'shared', capabilities: { write: false }, disabled_modules: [] },
        { id: 'other', capabilities: write },
      ]),
    ).toEqual([{ id: 'mine', modules: ['tires'] }])
  })
})
