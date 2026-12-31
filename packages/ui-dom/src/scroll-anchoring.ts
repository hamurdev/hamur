import { resolveScrollInset } from '@hamur/ui-core/active-section'
import { ownerWindow } from '@hamur/ui-utils/owner'

// Scroll padding cannot be negative, even when a calculation resolves below zero.
export function resolveScrollPadding(value: string, size: number) {
  return Math.max(0, resolveScrollInset(value, size))
}

/** Where the top of an element aligns when scrolled to the start of the viewport. */
export function getScrollAlignmentTop(viewport: HTMLElement, element: Element) {
  const size = viewport.clientHeight
  const padding = ownerWindow(viewport).getComputedStyle(viewport).scrollPaddingTop
  const margin = ownerWindow(element).getComputedStyle(element).scrollMarginTop
  return (
    viewport.getBoundingClientRect().top +
    viewport.clientTop +
    resolveScrollPadding(padding, size) +
    resolveScrollInset(margin ?? '', size)
  )
}

// Pass no value to restore. Leave later inline changes alone, even on a subsequent resize.
export function temporaryScrollStyle({ style }: HTMLElement, property: string) {
  const read = () => style.getPropertyValue(property)
  const value = read()
  const priority = style.getPropertyPriority(property)
  let written: string | undefined
  return (next?: string) => {
    if (written !== undefined && (read() !== written || style.getPropertyPriority(property))) return
    if (next === undefined) {
      style.setProperty(property, value, priority)
    } else {
      style.setProperty(property, next)
      // CSSOM can serialize a calculation differently from the expression we supplied.
      written = read()
    }
  }
}

const suspensions = new WeakMap<HTMLElement, { count: number; restore: () => void }>()

/** Keep the browser from applying a second correction until every controller releases the scroll. */
export function suspendScrollAnchoring(element: HTMLElement) {
  let state = suspensions.get(element)
  if (!state) {
    const anchor = temporaryScrollStyle(element, 'overflow-anchor')
    anchor('none')
    state = { count: 0, restore: anchor }
    suspensions.set(element, state)
  }
  state.count += 1
  let released = false
  return () => {
    if (released) return
    released = true
    state.count -= 1
    if (state.count) return
    suspensions.delete(element)
    state.restore()
  }
}
