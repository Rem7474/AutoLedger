import { describe, expect, it } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { legacyRoutes, legacyTarget } from './legacyRoutes'

const page = { template: '<div />' }
const router = createRouter({
  history: createMemoryHistory(),
  routes: [...legacyRoutes, ...['/', '/drives', '/energy', '/costs', '/maintenance', '/odometer'].map((path) => ({ path, component: page }))],
})

describe('legacyRoutes', () => {
  it.each([
    ['/fleet', '/?scope=all'],
    ['/carpools', '/drives?tab=CARPOOLS'],
    ['/carpools?open=12', '/drives?open=12&tab=CARPOOLS'],
    ['/consumption', '/energy'],
    ['/consumption?tab=CHARGES&missing=1', '/energy?missing=1&tab=CHARGES'],
    ['/manual', '/odometer'],
    ['/manual?tab=ODOMETER', '/odometer'],
    ['/manual?tab=ENERGY', '/energy?tab=SETTINGS'],
    ['/manual?tab=fuel', '/energy?tab=HISTORY'],
    ['/expenses', '/costs?theme=tolls'],
    ['/expenses?tab=TOLLS&v=7', '/costs?v=7&theme=tolls'],
    ['/expenses?tab=FIXED', '/costs'],
    ['/expenses?tab=DOCUMENTS', '/costs?tab=DOCUMENTS'],
    ['/expenses?tab=MAINTENANCE', '/maintenance?tab=HISTORY'],
    ['/expenses?tab=REMINDERS', '/maintenance'],
    ['/expenses?tab=CHARGES', '/energy?tab=CHARGES'],
    ['/expenses?tab=FUEL&tab=TOLLS', '/energy?tab=FUEL'],
  ])('%s opens %s', async (from, to) => {
    await router.push(from)
    expect(router.currentRoute.value.fullPath).toBe(to)
  })

  it('leaves the other addresses alone', () => {
    expect(legacyTarget('/costs', {})).toBeNull()
    expect(legacyTarget('/toString', {})).toBeNull()
  })
})
