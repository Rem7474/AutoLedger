import { describe, expect, it } from 'vitest'
import { unavailableSections } from './unavailableSections'

describe('unavailableSections', () => {
  it('keeps the sections the page shows, in its order', () => {
    expect(unavailableSections(['carpools', 'fuel', 'reminders'])).toEqual(['reminders', 'carpools'])
  })
  it('is empty when the answer names none', () => {
    expect(unavailableSections(undefined)).toEqual([])
  })
})
