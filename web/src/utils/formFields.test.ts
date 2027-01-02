import { describe, expect, it } from 'vitest'
import { nextFieldIndex, type FormField } from './formFields'

const typed: FormField = { visible: true, typed: true }
const hidden: FormField = { visible: false, typed: true }
const checkbox: FormField = { visible: true, typed: false }
const disabled: FormField = { visible: true, typed: true, disabled: true }

describe('nextFieldIndex', () => {
  it('goes to the following typed field', () => {
    expect(nextFieldIndex([typed, typed, typed], 0)).toBe(1)
  })

  it('skips what is hidden, disabled or not typed', () => {
    expect(nextFieldIndex([typed, checkbox, hidden, disabled, typed], 0)).toBe(4)
  })

  it('finds nothing after the last visible field', () => {
    expect(nextFieldIndex([typed, typed, hidden], 1)).toBe(-1)
    expect(nextFieldIndex([typed, checkbox], 0)).toBe(-1)
  })
})
