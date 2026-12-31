import { LINK_ROW_KEYS, getLinkRowKeyTarget } from '@hamur/ui-core/link-row'
import { ownerDocument, ownerWindow } from '@hamur/ui-utils/owner'
import { activeElement, closest } from '@hamur/ui-utils/shadowDom'
import { isFocusable } from './popups/tabbable'

export const isRtl = (element: Element) =>
  ownerWindow(element).getComputedStyle(element).direction === 'rtl'

/**
 * Moves focus along a row of links that are all tab stops, on Left, Right, Home and End pressed with
 * no modifier. `getTargets` gives what each entry focuses, in order; hidden and inert ones are
 * skipped.
 */
export function moveLinkRowFocus(
  event: KeyboardEvent,
  root: Element,
  listSelector: string,
  getTargets: () => (HTMLElement | null)[],
) {
  if (
    event.defaultPrevented ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    !LINK_ROW_KEYS.has(event.key)
  ) {
    return
  }
  const targets = getTargets().filter((each): each is HTMLElement => isFocusable(each))
  const focused = activeElement(ownerDocument(root)) as HTMLElement
  const index = targets.indexOf(focused)
  if (index < 0) return
  event.preventDefault()
  const list = closest(focused, listSelector) ?? root
  const next = getLinkRowKeyTarget(event.key, index, targets.length, isRtl(list))
  if (next !== null) targets[next].focus()
}
