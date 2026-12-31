import { getComputedStyle } from '@floating-ui/utils/dom'
import {
  LIVE_ANNOUNCER_CLEAR_DELAY,
  LIVE_ANNOUNCER_MOUNT_DELAY,
  getLiveAnnouncerMissingWarning,
  getLiveRegionProps,
} from '@hamur/ui-core/live-announcer'
import type { AnnounceOptions, LiveAnnouncerPoliteness, LiveAnnouncerState } from '@hamur/ui-core'
import { definePrimitive } from '@hamur/ui-core/primitive/define'
import { visuallyHiddenCssText } from '@hamur/ui-core/visually-hidden'
import { createLogOnce } from '@hamur/ui-utils/createLogOnce'
import { activeElement } from '@hamur/ui-utils/shadowDom'
import { LIVE_REGION_MARKER, getLiveRegionText } from './live-status'
import { isHiddenByStyles } from './popups/listIndex'
import { Timeout } from './popups/timeout'
import type { PartTree } from '@hamur/ui-core/primitive/index'

const HIDDEN_SELECTOR = '[hidden], [inert], [aria-hidden="true"]'

// Core's warning text carries the `Base UI:` prefix already.
const warnOnce = createLogOnce('warn')

interface Region {
  element: HTMLElement
  queue: Map<string, number>
  lastText: string
  timer: Timeout
}

interface Announcer {
  element: HTMLElement
  mountedAt: number
  regions: Record<LiveAnnouncerPoliteness, Region>
}

const announcers = new Set<Announcer>()
let sequence = 0

function createRegion(element: HTMLElement): Region {
  return {
    element,
    queue: new Map(),
    lastText: '',
    timer: new Timeout(),
  }
}

/**
 * Registers a mounted LiveAnnouncer: its element and its polite and assertive regions. Returns the
 * cleanup, which drops the messages it holds and its timers.
 */
export function registerLiveAnnouncer(
  element: HTMLElement,
  politeRegion: HTMLElement,
  assertiveRegion: HTMLElement,
) {
  const announcer = {
    element,
    mountedAt: Date.now(),
    regions: { polite: createRegion(politeRegion), assertive: createRegion(assertiveRegion) },
  }
  announcers.add(announcer)

  return () => {
    if (!announcers.delete(announcer)) return
    for (const region of Object.values(announcer.regions)) {
      region.queue.clear()
      region.timer.clear()
      if (region.lastText) clear(region)
    }
  }
}

/** Has screen readers speak `message` through the mounted LiveAnnouncer nearest to focus. */
export function announce(message: string, options?: AnnounceOptions) {
  if (typeof document === 'undefined' || message.trim() === '') {
    return
  }

  enqueue(options?.politeness === 'assertive' ? 'assertive' : 'polite', [[message, sequence++]])
}

function enqueue(priority: LiveAnnouncerPoliteness, messages: Iterable<[string, number]>) {
  const announcer = findAnnouncer(priority)
  if (!announcer) {
    if (process.env.NODE_ENV !== 'production') {
      warnOnce(
        [...announcers].some(({ element }) => element.isConnected)
          ? 'Base UI: announce() found no accessible live region. Mount a LiveAnnouncer outside hidden or inert content in the focused document.'
          : getLiveAnnouncerMissingWarning(),
      )
    }
    return
  }

  const { queue, timer } = announcer.regions[priority]
  const scheduled = queue.size
  mergeQueue(queue, messages)
  if (scheduled) return

  const hold = announcer.mountedAt + LIVE_ANNOUNCER_MOUNT_DELAY - Date.now()
  const flush = () => write(announcer, priority)
  if (hold > 0) timer.start(hold, flush)
  else queueMicrotask(flush)
}

function mergeQueue(queue: Map<string, number>, messages: Iterable<[string, number]>) {
  for (const [message, order] of messages) {
    queue.set(message, Math.min(queue.get(message) ?? order, order))
  }
}

function available({ element }: Region) {
  const visible = element.checkVisibility?.()
  if (!(visible ?? element.isConnected) || isHiddenByStyles(getComputedStyle(element))) return false
  for (
    let node: Node | null = element;
    node && node !== element.ownerDocument;
    node = parent(node)
  ) {
    if (node.nodeType !== 1) continue
    const ancestor = node as Element
    if (
      ancestor.matches(HIDDEN_SELECTOR) ||
      (visible == null && getComputedStyle(ancestor).display === 'none')
    ) {
      return false
    }
  }
  return true
}

function write(announcer: Announcer, priority: LiveAnnouncerPoliteness) {
  const region = announcer.regions[priority]
  const { queue, element } = region
  if (!queue.size) return
  region.queue = new Map()
  // The dialog may have become inert while a newly mounted region held its messages.
  if (!available(region)) return enqueue(priority, queue)
  // A mature fallback can write before a hidden region reaches its mount deadline.
  for (const other of announcers) {
    const pending = other.regions[priority]
    if (
      pending.queue.size &&
      pending.element.ownerDocument === element.ownerDocument &&
      !available(pending)
    ) {
      mergeQueue(queue, pending.queue)
      pending.queue.clear()
      // Cancel a mount hold, but keep the clear deadline of an earlier write.
      if (!pending.lastText) pending.timer.clear()
    }
  }
  // A fallback may already hold newer messages. Sort only this private copy.
  const messages = [...queue.keys()].sort((a, b) => queue.get(a)! - queue.get(b)!)
  const text = messages.join('\n')
  if (getLiveRegionText(text, region.lastText, element.textContent) !== text) {
    messages[messages.length - 1] += LIVE_REGION_MARKER
  }
  region.lastText = text

  element.replaceChildren(
    ...messages.map((item) => {
      const child = element.ownerDocument.createElement('div')
      child.textContent = item
      return child
    }),
  )

  region.timer.start(LIVE_ANNOUNCER_CLEAR_DELAY, () => clear(region))
}

function clear(region: Region) {
  region.element.replaceChildren()
  region.lastText = ''
}

function findAnnouncer(priority: LiveAnnouncerPoliteness) {
  let best: Announcer | undefined
  let bestDepth = Infinity
  let doc = document
  for (const { element } of announcers) {
    if (doc.hasFocus()) break
    if (element.ownerDocument.hasFocus()) doc = element.ownerDocument
  }
  let focused = activeElement(doc)
  while (focused?.localName === 'iframe') {
    const child = (focused as HTMLIFrameElement).contentDocument
    if (!child) break
    doc = child
    focused = activeElement(doc)
  }
  const depths = new Map<Node, number>()
  for (let node: Node | null = focused ?? doc; node; node = parent(node)) {
    depths.set(node, depths.size)
  }
  for (const announcer of announcers) {
    const { element } = announcer
    if (!depths.has(element.ownerDocument) || !available(announcer.regions[priority])) continue
    let node: Node | null = element
    while (node && !depths.has(node)) node = parent(node)
    const depth = depths.get(node ?? doc)!
    if (depth <= bestDepth) {
      best = announcer
      bestDepth = depth
    }
  }
  return best
}

function parent(node: Node) {
  if (node.nodeType === 11) return (node as ShadowRoot).host ?? null
  return (
    (node as Element).assignedSlot ??
    node.parentNode ??
    (node as Document).defaultView?.frameElement ??
    null
  )
}

type LiveAnnouncerSlot = 'root' | LiveAnnouncerPoliteness

const noState = (): LiveAnnouncerState => ({})

const region = (politeness: LiveAnnouncerPoliteness) => ({
  attrs: { ...getLiveRegionProps(politeness), 'aria-atomic': 'true' },
  bind: (el: Element, part: { api: LiveAnnouncerApi }) =>
    part.api.attach(politeness, el as HTMLElement),
  state: noState,
})

const apis = new WeakMap<object, LiveAnnouncerApi>()

export interface LiveAnnouncerApi {
  /** A part's element (its `bind`); the three registered register the announcer. Returns the detach. */
  attach(slot: LiveAnnouncerSlot, element: HTMLElement): () => void
}

/**
 * LiveAnnouncer as a primitive (01 · The primitive): a visually hidden `root` holding a `polite`
 * and an `assertive` region, which the renderer renders as the root's children. Once the three are
 * in the page the announcer is registered (`registerLiveAnnouncer`) and `announce()` reaches it.
 */
export const liveAnnouncerPrimitive = /* @__PURE__ */ definePrimitive({
  name: 'live-announcer',
  api: (context): LiveAnnouncerApi => {
    // One per instance: a renderer that keeps a destroyed instance (StrictMode) builds the api
    // again, while the parts stay bound.
    const previous = apis.get(context.instance)
    if (previous) return previous
    const elements: Partial<Record<LiveAnnouncerSlot, { element: HTMLElement }>> = {}
    let release: (() => void) | undefined
    const api: LiveAnnouncerApi = {
      attach(slot, element) {
        const changed = elements[slot]?.element !== element
        const binding = { element }
        elements[slot] = binding
        const { root, polite, assertive } = elements
        if (changed && root && polite && assertive) {
          release?.()
          release = registerLiveAnnouncer(root.element, polite.element, assertive.element)
        }
        return () => {
          if (elements[slot] !== binding) return
          delete elements[slot]
          release?.()
          release = undefined
        }
      },
    }
    apis.set(context.instance, api)
    return api
  },
  slots: (slot) => ({
    root: slot({
      attrs: { style: visuallyHiddenCssText },
      bind: (el, part) => part.api.attach('root', el as HTMLElement),
      state: noState,
    }),
    polite: slot(region('polite')),
    assertive: slot(region('assertive')),
  }),
})

/** The element each part renders as (`scripts/ui/gen-parts.ts`). */
export const liveAnnouncerTags = { root: 'div', polite: 'div', assertive: 'div' } as const

/** The text of the docs data (`scripts/ui/docs/primitive.ts`): what the descriptors cannot hold. */
export const liveAnnouncerDocs = {
  component: 'LiveAnnouncer',
  source: 'packages/ui-dom/src/live-announcer.ts',
  parts: {
    LiveAnnouncer: {
      slot: 'root',
      export: 'LiveAnnouncer',
      description:
        'A visually hidden element holding a polite and an assertive live region, which `announce()`\nwrites its messages into.\nRenders a `<div>` element.',
      options: true,
      attributes: {},
    },
  },
  others: [
    {
      name: 'announce',
      description:
        'Has screen readers speak `message` through the mounted LiveAnnouncer nearest to focus.',
    },
  ],
}

export const liveAnnouncerTree: PartTree = {
  component: 'LiveAnnouncer',
  root: { part: 'LiveAnnouncer', options: true },
}
