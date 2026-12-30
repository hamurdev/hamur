import { getParentNode, isLastTraversableNode } from '@floating-ui/utils/dom'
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

/** A list or one of its wrappers can switch slots without another render. */
export function observeScrollSlots(observer: MutationObserver, element: HTMLElement) {
  for (let node: Node = element; !isLastTraversableNode(node); node = getParentNode(node)) {
    if (node.parentElement?.shadowRoot) observer.observe(node, { attributeFilter: ['slot'] })
  }
}
