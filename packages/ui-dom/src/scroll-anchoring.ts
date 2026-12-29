import { resolveScrollInset } from '@hamur/ui-core'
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

/** Keep the browser from applying a second correction while the controller owns the scroll. */
export function suspendScrollAnchoring({ style }: HTMLElement) {
  const property = 'overflow-anchor'
  const value = style.getPropertyValue(property)
  const priority = style.getPropertyPriority(property)
  style.setProperty(property, 'none')
  return () => style.setProperty(property, value, priority)
}
