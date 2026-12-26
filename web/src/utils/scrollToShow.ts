export interface Viewport {
  start: number
  size: number
  content: number
}

/** The width of the fade on an edge that hides more tabs, plus a glimpse of the next one. */
export const EDGE = 48

/** The scroll position that shows `item` whole and clear of the faded edges, moving as little as possible. */
export function scrollToShow(view: Viewport, item: { start: number; size: number }, edge = EDGE): number {
  const max = Math.max(0, view.content - view.size)
  let start = view.start
  if (item.start + item.size + edge > start + view.size) start = item.start + item.size + edge - view.size
  if (item.start - edge < start) start = item.start - edge
  return Math.min(max, Math.max(0, start))
}
