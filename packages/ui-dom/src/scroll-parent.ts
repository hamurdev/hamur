import { getParentNode, isLastTraversableNode } from '@floating-ui/utils/dom'
import { ownerDocument, ownerWindow } from '@hamur/ui-utils/owner'
import { findScrollableAncestor } from './scrollable'
import type { ScrollAxis } from './scrollable'
import { getComposedParent } from './surface-press'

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
export function observeScrollSlots(element: HTMLElement, changed: () => void, watchLock = false) {
  const Mutation = ownerWindow(element).MutationObserver
  if (!Mutation) return null
  const observer = new Mutation(() => {
    // A forwarding slot can change without changing the scroll parent itself.
    observer.disconnect()
    watch()
    changed()
  })
  function watch() {
    for (let node: Node = element; !isLastTraversableNode(node); node = getParentNode(node)) {
      if (node.parentElement?.shadowRoot) observer.observe(node, { attributeFilter: ['slot'] })
    }
    if (watchLock) {
      observer.observe(ownerDocument(element).documentElement, {
        attributeFilter: ['data-base-ui-scroll-locked'],
      })
    }
  }
  watch()
  return observer
}

/** Scheduler can target an overflow container before it fills. Dragging needs room to scroll. */
export function findScrollContainer(
  element: HTMLElement,
  axis: 'block' | 'inline',
  requireOverflow = false,
) {
  const doc = ownerDocument(element)
  const win = ownerWindow(element)
  const inline = axis === 'inline'
  for (
    let node = getComposedParent(element);
    node && node !== doc.body && node !== doc.documentElement;
    node = getComposedParent(node)
  ) {
    const style = win.getComputedStyle(node)
    if (!/(auto|scroll)/.test(inline ? style.overflowX : style.overflowY)) continue
    if (
      !requireOverflow ||
      (inline ? node.scrollWidth > node.clientWidth : node.scrollHeight > node.clientHeight)
    ) {
      return node as HTMLElement
    }
  }
  return null
}
