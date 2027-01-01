import { addEventListener } from '@hamur/ui-utils/addEventListener'
import { activeElement } from '@hamur/ui-utils/shadowDom'
import { focusEntryControl } from './focus-entry-control'

export { getFirstControl } from './focus-entry-control'

/** Whether `element` has focus, in a shadow tree too. */
export function isFocused(element: Element) {
  return activeElement(element.ownerDocument) === element
}

/** Lets `element` take focus until it loses it; returns the removal, for one that never got it. */
export function addTemporaryTabIndex(element: HTMLElement): () => void {
  return installTabIndex(element) ?? (() => {})
}

function installTabIndex(element: HTMLElement) {
  if (element.hasAttribute('tabindex')) return undefined
  element.tabIndex = -1
  let stop: (() => void) | undefined = addEventListener(element, 'blur', remove)
  function remove() {
    if (!stop) return
    stop()
    stop = undefined
    if (element.getAttribute('tabindex') === '-1') element.removeAttribute('tabindex')
  }
  return remove
}

/**
 * Focuses `element` without scrolling. One that takes no focus gets a `tabindex="-1"` until it
 * loses the focus; one with a `tabindex` of its own is left as it is. Returns whether it has focus.
 */
export function focusWithTabIndex(element: HTMLElement) {
  // The target may immediately redirect focus, even back to the original control.
  let entered = false
  const stop = addEventListener(
    element,
    'focus',
    () => {
      entered = true
    },
    true,
  )
  try {
    element.focus({ preventScroll: true })
  } finally {
    stop()
  }
  if (isFocused(element)) return true
  if (entered) return false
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
