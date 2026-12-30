import { ownerWindow } from '@hamur/ui-utils/owner'

const UNREAD_TAGS = /* @__PURE__ */ new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT'])

/**
 * The text of `nodes` as it is read out: what is rendered, with the `alt` of its images, a space
 * between blocks, and without what assistive technology does not get or `isSkipped` leaves out.
 */
export function readText(
  nodes: Iterable<Node>,
  isSkipped: (element: Element, style: CSSStyleDeclaration) => boolean,
): string {
  let text = ''
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      text += (node as Text).data
      return
    }
    if (node.nodeType !== 1) return
    const element = node as HTMLElement
    if (
      UNREAD_TAGS.has(element.tagName) ||
      element.hidden ||
      element.getAttribute('aria-hidden') === 'true'
    ) {
      return
    }
    const style = ownerWindow(element).getComputedStyle(element)
    const { display } = style
    if (display === 'none' || isSkipped(element, style)) return
    if (element.tagName === 'IMG' || element.tagName === 'BR') {
      text += ` ${element.getAttribute('alt') ?? ''} `
      return
    }
    const inline = display === 'inline' || display === 'contents' || display === ''
    if (!inline) text += ' '
    element.childNodes.forEach(walk)
    if (!inline) text += ' '
  }
  for (const node of nodes) walk(node)
  return text.replace(/\s+/g, ' ').trim()
}

function hasNameContent(element: Element, skipSlot: string | undefined, fromContent = true) {
  if (element.getAttribute('aria-label')?.trim() || element.getAttribute('title')?.trim())
    return true
  if (element.tagName === 'IMG' && element.getAttribute('alt')?.trim()) return true
  if (!fromContent) return false
  // A referenced label can provide a name even if the label itself is hidden.
  let named = false
  const text = readText(element.childNodes, (child) => {
    if (skipSlot && child.getAttribute('data-slot') === skipSlot) return true
    if (child.getAttribute('aria-label')?.trim()) named = true
    return false
  })
  return named || Boolean(text)
}

/**
 * A development check for author labels and readable content. Groups need an explicit name,
 * while an item can take its name from its children, excluding a decorative slot.
 */
export function hasAccessibleName(
  element: Element,
  {
    fromContent = true,
    skipSlot,
    observe,
  }: { fromContent?: boolean; skipSlot?: string; observe?: (node: Element) => void } = {},
) {
  const ids = element.getAttribute('aria-labelledby')?.trim()
  if (ids) {
    const root = element.getRootNode() as Document | ShadowRoot
    for (const id of ids.split(/\s+/)) {
      const label = root.getElementById?.(id)
      if (!label) continue
      observe?.(label)
      if (hasNameContent(label, skipSlot)) return true
    }
  }
  return hasNameContent(element, skipSlot, fromContent)
}
