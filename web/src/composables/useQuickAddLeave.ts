import { useRoute, useRouter, type RouteLocationRaw } from 'vue-router'
import { useQuickAddStore } from '@/stores/quickAdd'

/**
 * Goes from the quick entry sheet to a page that has the form. The open sheet holds a history entry: another page
 * replaces it and closes the sheet, but on the same page the sheet pops it first, and a navigation started before that
 * pop has landed would be cancelled by it.
 */
export function useQuickAddLeave() {
  const route = useRoute()
  const router = useRouter()
  const quickAdd = useQuickAddStore()

  return async (to: RouteLocationRaw): Promise<void> => {
    if (router.resolve(to).path === route.path && quickAdd.isOpen) {
      const popped = new Promise<void>((resolve) => window.addEventListener('popstate', () => resolve(), { once: true }))
      quickAdd.close()
      await popped
    }
    await router.push(to)
  }
}
