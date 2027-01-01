import { TEXT_BREAK } from '@hamur/ui-core/text-match'
import { ownerWindow } from '@hamur/ui-utils/owner'
import { getComposedParent } from './surface-press'

/**
 * The text of a region as one string, with the text nodes it came from, so an offset in the string
 * becomes a DOM position and back. Input values, shadow trees, frames and generated content are
 * not part of it.
 */

export interface WalkedText {
  /** The text of the nodes, with `TEXT_BREAK` between blocks. */
  readonly text: string
  readonly nodes: readonly Text[]
  /** Where each node starts in `text`. */
  readonly starts: readonly number[]
}

export interface TextWalkOptions {
  /** An element with this attribute, and all it holds, is left out. */
  ignoreAttribute?: string | undefined
  /** Where the elements read are kept, so the next walk reads the changed ones alone. */
  cache?: TextWalkCache | undefined
}

/** What an element adds to the text: its nodes and its children's pieces, `null` for a break. */
type TextPiece = readonly (Text | TextPiece | null)[]

/** The pieces of the elements read before. A new one makes the next walk read every element. */
export type TextWalkCache = WeakMap<Node, TextPiece>

/** Makes the next walk read `node` and what is around it again, and not the rest inside it. */
export function forgetText(cache: TextWalkCache, node: Node) {
  for (let each: Node | null = node; each; each = each.parentNode) cache.delete(each)
}

const UNRENDERED = new Set(['script', 'style', 'template', 'noscript'])
/** What stands in the text without being part of it: no match goes across. */
const BREAKS = new Set([
  'br',
  'hr',
  'textarea',
  'select',
  'iframe',
  'object',
  'audio',
  'video',
  'canvas',
])
const NOTHING: TextPiece = []
const BREAK: TextPiece = [null]
// A cache stays tied to its first exclusion rule. Walks with another rule bypass it.
const cacheRules = new WeakMap<TextWalkCache, string | undefined>()

/** Whether `element` is folded in a way the browser's own find opens: `hidden="until-found"`. */
export const isUntilFound = (element: Element) =>
  element.getAttribute('hidden')?.toLowerCase() === 'until-found'

const isInline = (display: string) =>
  display === '' || display === 'contents' || display === 'ruby' || display.startsWith('inline')

export function isTextExcluded(element: Element, ignoreAttribute?: string) {
  return (
    element.hasAttribute('inert') ||
    (element.hasAttribute('hidden') && !isUntilFound(element)) ||
    (ignoreAttribute !== undefined && element.hasAttribute(ignoreAttribute))
  )
}

/**
 * Reads the text of `root`. What is not rendered is left out (`hidden`, `display: none`,
 * `visibility: hidden`), and so is what is `inert` or ignored, which breaks the text where it
 * stands; what a find can open is kept (`hidden="until-found"` and a closed `<details>`).
 */
export function walkText(root: Element, options: TextWalkOptions = {}): WalkedText {
  const { ignoreAttribute, cache } = options
  if (cache) {
    if (!cacheRules.has(cache)) cacheRules.set(cache, ignoreAttribute)
    else if (cacheRules.get(cache) !== ignoreAttribute) return readText(root, { ignoreAttribute })
  }
  return readText(root, options)
}

/** The caller owns a cache dedicated to one ignore rule. */
export function readText(root: Element, { ignoreAttribute, cache }: TextWalkOptions): WalkedText {
  const win = ownerWindow(root)
  const read = (element: Element): TextPiece => {
    const { localName } = element
    if (UNRENDERED.has(localName)) return NOTHING
    const { display, visibility } = win.getComputedStyle(element)
    // A browser without `until-found` does not render it.
    if (display === 'none' && !isUntilFound(element)) return NOTHING
    if (BREAKS.has(localName) || isTextExcluded(element, ignoreAttribute)) return BREAK
    const isVisible = visibility === '' || visibility === 'visible'
    const isBlock = element !== root && !isInline(display)
    const piece: (Text | TextPiece | null)[] = isBlock ? [null] : []
    for (let node = element.firstChild; node; node = node.nextSibling) {
      if (node.nodeType === 3) {
        if (isVisible) piece.push(node as Text)
      } else if (node.nodeType === 1) {
        piece.push(pieceOf(node as Element))
      }
    }
    if (isBlock) piece.push(null)
    return piece
  }
  const pieceOf = (element: Element) => {
    let piece = cache?.get(element)
    if (!piece) {
      piece = read(element)
      cache?.set(element, piece)
    }
    return piece
  }

  const parts: string[] = []
  const nodes: Text[] = []
  const starts: number[] = []
  let length = 0
  let isBroken = true
  const add = (piece: TextPiece) => {
    for (const each of piece) {
      if (each === null) {
        if (isBroken) continue
        parts.push(TEXT_BREAK)
        length += 1
        isBroken = true
      } else if (Array.isArray(each)) {
        add(each)
      } else {
        const node = each as Text
        if (node.data === '') continue
        nodes.push(node)
        starts.push(length)
        parts.push(node.data)
        length += node.data.length
        isBroken = false
      }
    }
  }
  for (let parent = getComposedParent(root); parent; parent = getComposedParent(parent)) {
    if (
      isTextExcluded(parent, ignoreAttribute) ||
      (!isUntilFound(parent) && win.getComputedStyle(parent).display === 'none')
    ) {
      return { text: '', nodes, starts }
    }
  }
  add(pieceOf(root))
  return { text: parts.join(''), nodes, starts }
}

/** The index of the last node that starts at or before `offset`. */
function nodeAt({ starts }: WalkedText, offset: number) {
  let low = 0
  let high = starts.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (starts[middle] <= offset) low = middle + 1
    else high = middle
  }
  return low - 1
}

/** The `Range` from `start` to `end` of the text; `null` when the nodes changed since. */
export function createTextRange(walked: WalkedText, start: number, end: number): Range | null {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start >= end) return null
  const first = nodeAt(walked, start)
  const last = nodeAt(walked, end - 1)
  if (first < 0 || last < 0) return null
  for (let index = first; index <= last; index++) {
    const data = walked.nodes[index].data
    const offset = walked.starts[index]
    const left = index === first ? start - offset : 0
    const right = index === last ? end : walked.starts[index + 1]
    const current = data.slice(left, index === last ? end - offset : undefined)
    if (current !== walked.text.slice(offset + left, right)) return null
  }
  return rangeOfMatch(walked, start, end, first, last)
}

/** Builds a range for a match immediately after walking, before the DOM can change. */
export function rangeOfMatch(
  walked: WalkedText,
  start: number,
  end: number,
  first = nodeAt(walked, start),
  last = nodeAt(walked, end - 1),
): Range | null {
  if (first < 0 || last < 0) return null
  const from = walked.nodes[first]
  const to = walked.nodes[last]
  const fromOffset = start - walked.starts[first]
  const toOffset = end - walked.starts[last]
  if (fromOffset > from.data.length || toOffset > to.data.length) return null
  const range = from.ownerDocument.createRange()
  range.setStart(from, fromOffset)
  range.setEnd(to, toOffset)
  return range
}

/**
 * Where a DOM position is in the text: that of the first text after it when the position is in no
 * walked node, and the text's length when nothing follows.
 */
export function getTextOffset({ nodes, starts, text }: WalkedText, container: Node, offset = 0) {
  const own = nodes.indexOf(container as Text)
  if (own !== -1) return starts[own] + Math.min(offset, nodes[own].data.length)
  const child = container.childNodes[offset]
  const index = nodes.findIndex((node) => {
    if (child) {
      const position = child.compareDocumentPosition(node)
      return child === node || (position & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
    }
    const position = container.compareDocumentPosition(node)
    return (
      (position & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 &&
      (position & Node.DOCUMENT_POSITION_CONTAINED_BY) === 0
    )
  })
  return index === -1 ? text.length : starts[index]
}
