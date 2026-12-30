import { isShadowRoot } from '@floating-ui/utils/dom'
import {
  LIVE_ANNOUNCER_CLEAR_DELAY,
  LIVE_ANNOUNCER_MOUNT_DELAY,
  getLiveAnnouncerMissingWarning,
} from '@hamur/ui-core'
import type { AnnounceOptions, LiveAnnouncerPoliteness, LiveAnnouncerState } from '@hamur/ui-core'
import { definePrimitive } from '@hamur/ui-core/primitive/index'
import { visuallyHiddenCssText } from '@hamur/ui-core/visually-hidden'
import { createLogOnce } from '@hamur/ui-utils/createLogOnce'
import { ownerDocument } from '@hamur/ui-utils/owner'
import { activeElement, closest } from '@hamur/ui-utils/shadowDom'
import { LIVE_REGION_MARKER, getLiveRegionText } from './live-status'
import { Timeout } from './popups/timeout'
import type { PartTree } from '@hamur/ui-core/primitive/index'

const HIDDEN_SELECTOR = '[hidden], [inert], [aria-hidden="true"]'

// Core's warning text carries the `Base UI:` prefix already.
const warnOnce = createLogOnce('warn')

interface Region {
  element: HTMLElement
  queue: Map<string, number>
  lastText: string
  scheduled: boolean
  hold: Timeout
  clear: Timeout
}

interface Announcer {
  element: HTMLElement
  mountedAt: number
  disposed: boolean
  regions: Record<LiveAnnouncerPoliteness, Region>
}

const announcers: Announcer[] = []
let sequence = 0

function createRegion(element: HTMLElement): Region {
  return {
    element,
    queue: new Map(),
    lastText: '',
    scheduled: false,
    hold: new Timeout(),
    clear: new Timeout(),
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
  const announcer: Announcer = {
    element,
    mountedAt: Date.now(),
    disposed: false,
    regions: { polite: createRegion(politeRegion), assertive: createRegion(assertiveRegion) },
  }
  announcers.push(announcer)

  return () => {
    announcer.disposed = true
    for (const region of Object.values(announcer.regions)) {
      region.queue.clear()
      region.hold.clear()
      region.clear.clear()
    }
    const index = announcers.indexOf(announcer)
    if (index !== -1) {
      announcers.splice(index, 1)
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
        announcers.some(({ element }) => element.isConnected)
          ? 'Base UI: announce() found no accessible live region. Mount a LiveAnnouncer outside hidden or inert content in the focused document.'
          : getLiveAnnouncerMissingWarning(),
      )
    }
    return
  }

  const region = announcer.regions[priority]
  for (const [message, order] of messages) {
    const current = region.queue.get(message)
    if (current === undefined || order < current) region.queue.set(message, order)
  }
  if (region.scheduled) {
    return
  }
  region.scheduled = true

  const hold = announcer.mountedAt + LIVE_ANNOUNCER_MOUNT_DELAY - Date.now()
  if (hold > 0) {
    region.hold.start(hold, () => write(announcer, priority))
  } else {
    queueMicrotask(() => write(announcer, priority))
  }
}

function available(region: Region) {
  return region.element.isConnected && !closest(region.element, HIDDEN_SELECTOR)
}

function write(announcer: Announcer, priority: LiveAnnouncerPoliteness) {
  const region = announcer.regions[priority]
  region.scheduled = false
  if (announcer.disposed) return
  const queue = region.queue
  region.queue = new Map()
  // The dialog may have become inert while a newly mounted region held its messages.
  if (!available(region)) return enqueue(priority, queue)
  // A fallback may already hold newer messages. Sort only this private copy.
  const messages = Array.from(queue.keys())
  messages.sort((a, b) => queue.get(a)! - queue.get(b)!)
  const text = messages.join('\n')
  const marked = getLiveRegionText(text, region.lastText, region.element.textContent ?? '') !== text
  region.lastText = text

  const doc = ownerDocument(region.element)
  region.element.replaceChildren(
    ...messages.map((item, index) => {
      const child = doc.createElement('div')
      child.textContent =
        marked && index === messages.length - 1 ? `${item}${LIVE_REGION_MARKER}` : item
      return child
    }),
  )

  region.clear.start(LIVE_ANNOUNCER_CLEAR_DELAY, () => {
    region.element.replaceChildren()
    region.lastText = ''
  })
}

function findAnnouncer(priority: LiveAnnouncerPoliteness) {
  let best: Announcer | undefined
  let bestDepth = -1
  let doc = document
  if (!doc.hasFocus()) {
    const other = announcers.find(({ element }) => element.ownerDocument.hasFocus())
    if (other) doc = other.element.ownerDocument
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
    if (!depths.has(element.ownerDocument) || !available(announcer.regions[priority])) {
      continue
    }
    let node: Node | null = element
    while (node && !depths.has(node)) node = parent(node)
    const depth = node ? depths.size - depths.get(node)! : 0
    if (depth >= bestDepth) {
      best = announcer
      bestDepth = depth
    }
  }
  return best
}

function parent(node: Node) {
  if (isShadowRoot(node)) return node.host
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
  attrs: {
    role: politeness === 'assertive' ? 'alert' : 'status',
    'aria-live': politeness,
    'aria-atomic': 'true',
  },
  bind: (el: Element, part: { api: LiveAnnouncerApi }) =>
    part.api.attach(politeness, el as HTMLElement),
  state: noState,
})

const boundParts = new WeakMap<
  object,
  {
    elements: Partial<Record<LiveAnnouncerSlot, { element: HTMLElement }>>
    release: (() => void) | undefined
  }
>()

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
    let bound = boundParts.get(context.instance)
    if (!bound) boundParts.set(context.instance, (bound = { elements: {}, release: undefined }))
    const parts = bound
    return {
      attach(slot, element) {
        const { elements } = parts
        const changed = elements[slot]?.element !== element
        const binding = { element }
        elements[slot] = binding
        const { root, polite, assertive } = elements
        if (root && polite && assertive && (changed || !parts.release)) {
          parts.release?.()
          parts.release = registerLiveAnnouncer(root.element, polite.element, assertive.element)
        }
        return () => {
          if (elements[slot] !== binding) return
          delete elements[slot]
          parts.release?.()
          parts.release = undefined
        }
      },
    }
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
