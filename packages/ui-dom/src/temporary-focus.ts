import { ownerDocument } from '@hamur/ui-utils/owner'
import { activeElement } from '@hamur/ui-utils/shadowDom'
import { focusEntryControl } from './focus-entry-control'

export { getFirstControl } from './focus-entry-control'

/** Whether `element` has focus, in a shadow tree too. */
export function isFocused(element: Element) {
  return activeElement(ownerDocument(element)) === element
}

/** Lets `element` take focus until it loses it; returns the removal, for one that never got it. */
export function addTemporaryTabIndex(element: HTMLElement): () => void {
  return installTabIndex(element) ?? (() => {})
}

function installTabIndex(element: HTMLElement) {
  if (element.hasAttribute('tabindex')) return undefined
  element.tabIndex = -1
  const remove = () => {
    element.removeEventListener('blur', remove)
    if (element.getAttribute('tabindex') === '-1') element.removeAttribute('tabindex')
  }
  element.addEventListener('blur', remove)
  return remove
}

/**
 * Focuses `element` without scrolling. One that takes no focus gets a `tabindex="-1"` until it
 * loses the focus; one with a `tabindex` of its own is left as it is. Returns whether it has focus.
 */
export function focusWithTabIndex(element: HTMLElement) {
  element.focus({ preventScroll: true })
  if (isFocused(element)) return true
  const remove = installTabIndex(element)
  if (!remove) return false
  element.focus({ preventScroll: true, focusVisible: false } as FocusOptions)
  if (isFocused(element)) return true
  remove()
  return false
}

/** Focuses the first control inside `container`, else `container` itself. Returns what has focus. */
export function focusFirstControl(container: HTMLElement, skip?: (element: Element) => boolean) {
  return focusEntryControl(container, skip) ?? (focusWithTabIndex(container) ? container : null)
}
