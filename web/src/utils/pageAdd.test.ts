import { describe, expect, it } from 'vitest'
import { ref } from 'vue'
import { currentPageAdd, registerPageAdd } from './pageAdd'

describe('pageAdd', () => {
  it('offers the newest action, follows its label, and gives back the previous one', () => {
    const label = ref('New drive')
    const run = () => {}
    const page = registerPageAdd(() => ({ label: label.value, run }))
    label.value = 'Nouveau trajet'
    expect(currentPageAdd.value).toEqual({ label: 'Nouveau trajet', run })
    const panel = registerPageAdd(() => ({ label: 'New carpool', run }))
    expect(currentPageAdd.value?.label).toBe('New carpool')
    panel()
    expect(currentPageAdd.value?.label).toBe('Nouveau trajet')
    page()
    expect(currentPageAdd.value).toBeNull()
  })
})
