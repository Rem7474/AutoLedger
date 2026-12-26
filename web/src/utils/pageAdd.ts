import { computed, shallowRef } from 'vue'

// What the page on screen adds. On a phone its button is not shown: the "+" of the top bar is the one add button, and
// its sheet offers the page's own action first.
export interface PageAdd {
  label: string
  run: () => void
}

// Newest last: a panel inside a page takes over while it is shown.
const registered = shallowRef<(() => PageAdd | null)[]>([])

/** Offers an action while its button is on the page; the returned function withdraws it. */
export function registerPageAdd(source: () => PageAdd | null): () => void {
  registered.value = [...registered.value, source]
  return () => {
    registered.value = registered.value.filter((s) => s !== source)
  }
}

export const currentPageAdd = computed<PageAdd | null>(() => registered.value[registered.value.length - 1]?.() ?? null)
