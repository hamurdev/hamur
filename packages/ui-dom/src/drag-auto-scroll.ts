import { ownerDocument, ownerWindow } from '@hamur/ui-utils/owner'
import { findScrollContainer } from './scroll-parent'

/** How close to a scroll container's edge a drag scrolls it. */
export const AUTO_SCROLL_EDGE = 24

export interface DragScrollport {
  container: HTMLElement
  /** The edges in viewport coordinates: the top and the bottom, or the left and the right. */
  start: number
  end: number
}

/**
 * The nearest scroll container of `element` along `axis` and the edges it scrolls between; with
 * `document`, the page and the viewport's edges when there is none.
 */
export function getDragScrollport(
  element: HTMLElement,
  axis: 'block' | 'inline',
  options?: { document?: boolean | undefined },
): DragScrollport | null {
  const inline = axis === 'inline'
  const container = findScrollContainer(element, axis, true)
  if (!container) {
    const page =
      options?.document && (ownerDocument(element).scrollingElement as HTMLElement | null)
    if (!page) {
      return null
    }
    const win = ownerWindow(element)
    return { container: page, start: 0, end: inline ? win.innerWidth : win.innerHeight }
  }
  const rect = container.getBoundingClientRect()
  return {
    container,
    start: inline ? rect.left : rect.top,
    end: inline ? rect.right : rect.bottom,
  }
}

/**
 * Scrolls the nearest scroll container of `element` along `axis` while a drag is near its edge:
 * `block` is the vertical axis, `inline` the horizontal one. With `document`, a drag with no
 * scroll container scrolls the page against the viewport's edges. `inset` is what covers the
 * edges, such as a sticky header, in CSS px.
 */
export function autoScrollOnDrag(
  element: HTMLElement,
  event: { clientX: number; clientY: number },
  axis: 'block' | 'inline',
  options?: {
    document?: boolean | undefined
    inset?: { start?: number | undefined; end?: number | undefined } | undefined
  },
) {
  const inline = axis === 'inline'
  const port = getDragScrollport(element, axis, options)
  if (!port) {
    return
  }
  const position = inline ? event.clientX : event.clientY
  const start = position - port.start - (options?.inset?.start ?? 0)
  const end = port.end - position - (options?.inset?.end ?? 0)
  // The sum is the unobscured width or height. Scroll only toward the nearer edge.
  if (start + end > 0 && start !== end && Math.min(start, end) < AUTO_SCROLL_EDGE) {
    const step = AUTO_SCROLL_EDGE / 2
    port.container[inline ? 'scrollLeft' : 'scrollTop'] += start < end ? -step : step
  }
}
