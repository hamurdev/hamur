import { isElement } from '@floating-ui/utils/dom'
import { ownerDocument } from '@hamur/ui-utils/owner'
import { activeElement, contains } from '@hamur/ui-utils/shadowDom'

function isTextSelectionControl(target: Element): target is HTMLInputElement | HTMLTextAreaElement {
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA'
}

function getExpandedControlSelection(doc: Document, rootElement: HTMLElement) {
  const activeEl = activeElement(doc)
  if (activeEl && contains(rootElement, activeEl) && isTextSelectionControl(activeEl)) {
    const { selectionStart, selectionEnd } = activeEl
    if (selectionStart != null && selectionEnd != null && selectionStart < selectionEnd) {
      return { control: activeEl, end: selectionEnd }
    }
  }

  return null
}

function within(root: HTMLElement, node: Node | null) {
  return contains(root, isElement(node) ? node : node?.parentElement)
}

function hasEndpointWithin(root: HTMLElement, selection: Selection) {
  return within(root, selection.anchorNode) || within(root, selection.focusNode)
}

/** Whether a text selection (in an input or in the page) touches `rootElement`. */
export function shouldIgnoreSwipeForTextSelection(
  doc: Document,
  rootElement: HTMLElement,
): boolean {
  if (getExpandedControlSelection(doc, rootElement)) {
    return true
  }

  const selection = doc.getSelection?.()
  if (!selection || selection.isCollapsed) {
    return false
  }

  return selection.containsNode(rootElement, true) || hasEndpointWithin(rootElement, selection)
}

/** Clears a text selection that began or ends inside `element` when a pointer swipe starts. */
export function clearSelectionWithin(element: HTMLElement | null) {
  if (!element) return
  const doc = ownerDocument(element)
  const controlSelection = getExpandedControlSelection(doc, element)
  if (controlSelection) {
    const { control, end } = controlSelection
    control.setSelectionRange(end, end)
  }

  const selection = doc.getSelection?.()
  if (!selection) return
  if (selection.rangeCount > 1) {
    // Firefox can hold multiple ranges. Removing one shifts the indexes of later ranges.
    for (let i = selection.rangeCount - 1; i >= 0; i--) {
      const range = selection.getRangeAt(i)
      if (
        !range.collapsed &&
        (within(element, range.startContainer) || within(element, range.endContainer))
      ) {
        selection.removeRange(range)
      }
    }
  } else if (!selection.isCollapsed && hasEndpointWithin(element, selection)) {
    selection.removeAllRanges()
  }
}
