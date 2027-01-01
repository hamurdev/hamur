/**
 * Marks ranges of text with the CSS Custom Highlight API, which changes no DOM. The page has one
 * highlight per name, shared by everything that marks with that name.
 */

import { getOrCreate } from './root-input'

interface HighlightLike {
  priority: number
  readonly size: number
  has(range: AbstractRange): boolean
  add(range: AbstractRange): unknown
  delete(range: AbstractRange): boolean
}

interface RegistryLike {
  get(name: string): HighlightLike | undefined
  set(name: string, highlight: HighlightLike): unknown
  delete(name: string): boolean
}

interface HighlightWindow {
  readonly CSS?: { readonly highlights?: RegistryLike | undefined } | undefined
  readonly Highlight?: (new () => HighlightLike) | undefined
}

interface Shared {
  readonly ranges: Map<AbstractRange, { count: number; inserted: boolean }>
  count: number
  unregister?: () => void
}

const users = new WeakMap<HighlightLike, Shared>()

export interface TextHighlight {
  /** Marks these ranges and no other of this owner. */
  set(ranges: Iterable<AbstractRange>): void
  /** Takes this owner's marks away; the last mark takes the highlight with it. */
  dispose(): void
}

const NOTHING: TextHighlight = { set() {}, dispose() {} }

/**
 * An owner of marks under `name`, styled with `::highlight(name)`. The highlight with the higher
 * `priority` is painted over another. In a browser without the API it marks nothing.
 */
export function createTextHighlight(win: Window, name: string, priority = 0): TextHighlight {
  const { CSS: css, Highlight } = win as unknown as HighlightWindow
  const registry = css?.highlights
  if (!registry || !Highlight) return NOTHING
  const registered = registry.get(name)
  const highlight = registered ?? new Highlight()
  const shared = getOrCreate(users, highlight, (): Shared => ({ ranges: new Map(), count: 0 }))
  if (!registered) {
    highlight.priority = priority
    registry.set(name, highlight)
    shared.unregister = () => {
      if (registry.get(name) === highlight && !highlight.size) registry.delete(name)
    }
  }
  shared.count += 1
  const { ranges } = shared
  let marked: Set<AbstractRange> | null = new Set()
  const set = (nextRanges: Iterable<AbstractRange>) => {
    if (!marked) return
    const next = new Set(nextRanges)
    for (const range of marked) {
      if (next.has(range)) continue
      const entry = ranges.get(range)!
      entry.count -= 1
      if (!entry.count) {
        ranges.delete(range)
        if (entry.inserted) highlight.delete(range)
      }
    }
    for (const range of next) {
      let entry = ranges.get(range)
      if (!entry) ranges.set(range, (entry = { count: 0, inserted: false }))
      if (!marked.has(range)) entry.count += 1
      // An application may have cleared the highlight since the last update.
      if (!highlight.has(range)) {
        highlight.add(range)
        entry.inserted = true
      }
    }
    marked = next
  }
  return {
    set,
    dispose() {
      if (!marked) return
      set([])
      marked = null
      shared.count -= 1
      if (!shared.count) {
        users.delete(highlight)
        shared.unregister?.()
      }
    },
  }
}
