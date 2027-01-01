import { isHTMLElement } from '@floating-ui/utils/dom'
import { ownerDocument } from '@hamur/ui-utils/owner'
import { activeElement } from '@hamur/ui-utils/shadowDom'
import { getParentElement, tabbable } from './popups/tabbable'

/** The first element inside `container` that Tab reaches and `skip` does not refuse. */
export function getFirstControl(
  container: Element | null | undefined,
  skip?: (element: Element) => boolean,
) {
  if (!container) return null
  return (
    (tabbable(container).find((element) => !skip?.(element)) as HTMLElement | undefined) ?? null
  )
}

/** A field may hand focus to a different control within the same entry. */
export function focusEntryControl(
  entry: Element | null | undefined,
  skip?: (element: Element) => boolean,
) {
  const control = getFirstControl(entry, skip)
  if (!control) return null
  control.focus()
  const active = activeElement(ownerDocument(control))
  if (active === control) return control
  if (!isHTMLElement(active) || skip?.(active)) return null
  let parent = getParentElement(active)
  while (parent && parent !== entry) parent = getParentElement(parent)
  return parent ? active : null
}
