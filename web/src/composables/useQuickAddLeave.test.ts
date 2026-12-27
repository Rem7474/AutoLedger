import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useQuickAddStore } from '@/stores/quickAdd'

const push = vi.fn()
vi.mock('vue-router', () => ({
  useRoute: () => ({ path: '/costs' }),
  useRouter: () => ({ push, resolve: (to: { path: string }) => ({ path: to.path }) }),
}))
import { useQuickAddLeave } from './useQuickAddLeave'

describe('useQuickAddLeave', () => {
  let window: EventTarget
  beforeEach(() => {
    push.mockReset()
    setActivePinia(createPinia())
    window = new EventTarget()
    vi.stubGlobal('window', window)
    useQuickAddStore().open()
  })

  it('goes straight to another page, whose arrival closes the sheet', async () => {
    await useQuickAddLeave()({ path: '/drives' })
    expect(push).toHaveBeenCalledWith({ path: '/drives' })
    expect(useQuickAddStore().isOpen).toBe(true)
  })

  it('waits for the sheet to give its history entry back on the same page', async () => {
    const left = useQuickAddLeave()({ path: '/costs' })
    expect(useQuickAddStore().isOpen).toBe(false)
    await Promise.resolve()
    expect(push).not.toHaveBeenCalled()
    window.dispatchEvent(new Event('popstate'))
    await left
    expect(push).toHaveBeenCalledWith({ path: '/costs' })
  })
})
