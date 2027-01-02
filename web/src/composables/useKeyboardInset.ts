import { onScopeDispose, ref, watch } from 'vue'
import type { Ref } from 'vue'

export interface ViewportBox {
  height: number
  offsetTop: number
  scale: number
}

// Scale is a float: a viewport that is not zoomed may report it a hair away from 1.
const isZoomed = (vv: ViewportBox) => Math.abs(vv.scale - 1) > 0.01

/**
 * How many px at the bottom of the layout viewport the on-screen keyboard covers. A pinch zoom also shrinks the visual
 * viewport, with no keyboard: nothing is covered then.
 */
export function coveredHeight(innerHeight: number, vv: ViewportBox): number {
  if (isZoomed(vv)) return 0
  return Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop))
}

/**
 * Follows `window.visualViewport` while `active` is true, for a layer anchored to the bottom edge: the on-screen keyboard
 * shrinks the visual viewport only (iOS, Android Chrome), so the layer has to lift itself above it. `covered` is the
 * height under the keyboard, `visibleHeight` what remains (null when unknown or zoomed). The focused field of `panel`
 * is scrolled back into view when the keyboard takes more room.
 */
export function useKeyboardInset(active: () => boolean, panel?: Ref<HTMLElement | null>) {
  const covered = ref(0)
  const visibleHeight = ref<number | null>(null)
  let viewport: VisualViewport | null = null

  function sync() {
    if (!viewport) return
    covered.value = coveredHeight(window.innerHeight, viewport)
    visibleHeight.value = isZoomed(viewport) ? null : viewport.height
  }

  function untrack() {
    viewport?.removeEventListener('resize', sync)
    viewport?.removeEventListener('scroll', sync)
    viewport = null
    covered.value = 0
    visibleHeight.value = null
  }

  function track() {
    viewport = (typeof window !== 'undefined' && window.visualViewport) || null
    viewport?.addEventListener('resize', sync)
    viewport?.addEventListener('scroll', sync)
    sync()
  }

  watch(active, (on) => (on ? track() : untrack()), { immediate: true })
  // After the DOM update, so the panel already has its new height
  watch(
    covered,
    (now, before) => {
      const field = typeof document !== 'undefined' ? document.activeElement : null
      if (now > before && field?.matches('input, select, textarea') && panel?.value?.contains(field)) {
        field.scrollIntoView({ block: 'nearest' })
      }
    },
    { flush: 'post' },
  )
  onScopeDispose(untrack)

  return { covered, visibleHeight }
}
