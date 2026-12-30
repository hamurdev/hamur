import { getParentNode } from '@floating-ui/utils/dom'
import { ownerDocument } from '@hamur/ui-utils/owner'
import { findScrollableAncestor } from './scrollable'
import type { ScrollAxis } from './scrollable'

/** A list may not overflow until it renders more items. Start outside the list itself. */
export function findListScrollParent(element: HTMLElement, axis: ScrollAxis) {
  return findScrollableAncestor(
    getParentNode(element),
    ownerDocument(element).documentElement,
    axis,
    true,
  )
}
