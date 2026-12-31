import { REASONS, createChangeEventDetails } from '@hamur/ui-core/events'
import {
  STICKY_AVAILABLE_HEIGHT,
  STICKY_COVERED,
  STICKY_DEFAULTS,
  STICKY_OFFSET,
  STICKY_PADDING,
  STICKY_TARGET_WARNING,
  getStickyTargetEdge,
  isStickyTargetPassed,
} from '@hamur/ui-core/sticky'
import type { ChangeEventDetails } from '@hamur/ui-core'
import { defineOptions, opt } from '@hamur/ui-core/primitive/options'
import { definePrimitive } from '@hamur/ui-core/primitive/define'
import type { AnyInstance, PartTree, ResolvedOptions } from '@hamur/ui-core/primitive/index'
import { addEventListener } from '@hamur/ui-utils/addEventListener'
import { ownerDocument, ownerWindow } from '@hamur/ui-utils/owner'
import { activeElement, contains } from '@hamur/ui-utils/shadowDom'
import { warn } from '@hamur/ui-utils/warn'
import { Timeout } from './popups/timeout'
import { isPageScroller } from './scroll-direction'
import { addStickyLayer, getStickyOffsets } from './sticky-layers'
import type { StickyLayerReason } from './sticky-layers'

export type StickyRevealTarget = Element | null | (() => Element | null)

export type StickyStuckChangeDetails = ChangeEventDetails<StickyLayerReason>
export type StickyRevealedChangeDetails = ChangeEventDetails<
  StickyLayerReason | typeof REASONS.focusOut | typeof REASONS.targetMissing
>

const stickyOptions = /* @__PURE__ */ defineOptions({
  side: /* @__PURE__ */ opt.enum(['top', 'bottom'] as const, {
    default: STICKY_DEFAULTS.side,
    doc: 'The edge the element holds. It decides the order the layers stack in and the total its height\nadds to; the CSS pins the element.',
  }),
  stack: /* @__PURE__ */ opt.boolean({
    default: STICKY_DEFAULTS.stack,
    doc: 'Whether its height pushes the later layers of its side and counts in the scroll padding.\nSet it to `false` for a side column, a section heading or a floating button.',
  }),
  scrollPadding: /* @__PURE__ */ opt.boolean({
    default: STICKY_DEFAULTS.scrollPadding,
    doc: 'Whether the scroll container gets `scroll-padding` for the stacked layers, so focus and anchors\nare not left under them. `false` on any layer of a container leaves it to the app.',
  }),
  revealTarget: /* @__PURE__ */ opt.value<StickyRevealTarget | undefined>({
    doc: 'The element this one repeats, or a function returning it. When set, the element is hidden and\n`inert` until the target has been scrolled past.',
  }),
  onStuckChange: /* @__PURE__ */ opt.callback<
    (stuck: boolean, eventDetails: StickyStuckChangeDetails) => void
  >({ doc: 'Event handler called when the element starts or stops holding its edge.' }),
  onRevealedChange: /* @__PURE__ */ opt.callback<
    (revealed: boolean, eventDetails: StickyRevealedChangeDetails) => void
  >({ doc: 'Event handler called when `revealTarget` reveals or hides the element.' }),
})

export type StickyOptions = ResolvedOptions<typeof stickyOptions>

export interface StickyView {
  readonly stuck: boolean
  readonly hidden: boolean
  readonly overflowing: boolean
  /** `null` until the layers are measured: a server renders no variable. */
  readonly offset: number | null
  readonly availableHeight: number | null
}

export interface StickyApi {
  attach(element: Element): () => void
}

const on = (flag: unknown) => (flag ? '' : undefined)
const px = (value: number) => `${Math.round(value * 100) / 100}px`

/** Far enough for every margin but the top one: only passing the top edge is a crossing. */
const FAR = '1000000px'

function createStickyApi(context: {
  instance: AnyInstance
  state: object
  options: object
  set(key: string, value: unknown): void
  onCommit(fn: () => void): () => void
}): StickyApi {
  const { instance } = context
  const state = context.state as StickyView
  const options = context.options as StickyOptions
  const set = (key: keyof StickyView, value: unknown) => {
    if (state[key] !== value) context.set(key, value)
  }
  return {
    attach(node) {
      const element = node as HTMLElement
      const doc = ownerDocument(element)
      const win = ownerWindow(element) as Window & typeof globalThis
      const checks = new Timeout()
      const focus = new Timeout()
      let disposed = false

      const setHidden = (
        hidden: boolean,
        reason: StickyRevealedChangeDetails['reason'],
        event?: Event,
      ) => {
        if (hidden === state.hidden) return
        set('hidden', hidden)
        options.onRevealedChange?.(!hidden, createChangeEventDetails(reason, event, element))
      }

      const layer = addStickyLayer(element, { side: options.side }, (facts, change) => {
        if (disposed) return
        instance.batch(() => {
          set('offset', facts.offset)
          set('availableHeight', facts.availableHeight)
          set('overflowing', facts.overflowing)
          if (facts.stuck !== state.stuck) {
            set('stuck', facts.stuck)
            options.onStuckChange?.(
              facts.stuck,
              createChangeEventDetails(change.reason, change.event, element),
            )
          }
          if (!disposed) reveal(change.reason, change.event)
        })
      })

      let target: Element | null = null
      let observer: IntersectionObserver | MutationObserver | undefined
      let observed: string | Node | undefined
      const unobserve = () => {
        observer?.disconnect()
        observer = undefined
        observed = undefined
      }
      const changed = (_: unknown, source: IntersectionObserver | MutationObserver) => {
        if (observer === source) reveal(REASONS.none)
      }
      const observe = (covered: number, height: number) => {
        if (!win.IntersectionObserver || !target) return
        const { scroller } = layer
        const root = isPageScroller(scroller) ? doc : scroller
        // Browsers round rootMargin to whole pixels. Track the remaining fraction
        // as a ratio of the target so a layout shift can cross it without a scroll.
        const edge = getStickyTargetEdge(covered)
        const margin = Math.floor(edge)
        // The predicate includes equality, but an intersection exits strictly below
        // its threshold. Nudge past the edge even after float32 ratio rounding.
        const threshold = height ? Math.min(1, (edge - margin + 1e-6) / height) : 0
        const key = `${margin}:${threshold}`
        if (key === observed && observer && 'root' in observer && observer.root === root) return
        unobserve()
        observed = key
        const init = {
          root,
          rootMargin: `${-margin}px ${FAR} ${FAR} ${FAR}`,
          // Horizontal clipping in a nested scroller must not reduce the vertical ratio.
          scrollMargin: `0px ${FAR}`,
          threshold: [0, threshold],
        }
        observer = new win.IntersectionObserver(changed, init)
        observer.observe(target)
      }

      const reveal = (reason: StickyRevealedChangeDetails['reason'], event?: Event) => {
        const given = options.revealTarget
        const next = typeof given === 'function' ? given() : given
        const current = next?.isConnected ? next : null
        if (current !== target || !given) unobserve()
        if (current !== target) {
          target = current
          // Even a target without a box can become visible without a scroll or a render.
          layer.update({ resizeTarget: target })
        }
        if (given === undefined) return setHidden(false, reason, event)
        const { scroller } = layer
        if (given && !current) {
          const scope = scroller.contains(element) ? scroller : element.getRootNode()
          if (observed !== scope) {
            unobserve()
            observed = scope
            observer = new win.MutationObserver(changed)
            observer.observe(scope, { childList: true, subtree: true })
          }
        }
        if (!current && process.env.NODE_ENV !== 'production' && !checks.isStarted()) {
          // A tick later: a target after this element in the tree mounts after it.
          checks.start(0, () => {
            const late = options.revealTarget
            const found = typeof late === 'function' ? late() : late
            if (late !== undefined && !found?.isConnected) warn(STICKY_TARGET_WARNING)
          })
        }
        let isPassed = false
        const visible = current && current.getClientRects().length > 0
        if (visible) {
          const edge = isPageScroller(scroller)
            ? 0
            : scroller.getBoundingClientRect().top + scroller.clientTop
          const covered =
            options.side === 'top' ? (layer.facts?.offset ?? 0) : getStickyOffsets(scroller).top
          const rect = current.getBoundingClientRect()
          observe(covered, rect.height)
          isPassed = isStickyTargetPassed(rect.bottom - edge, covered)
        }
        // `inert` would drop focus to the body: the element stays until focus leaves it.
        if (!isPassed && contains(element, activeElement(doc))) return
        setHidden(!isPassed, visible ? reason : REASONS.targetMissing, event)
      }

      const stops = [
        instance.watch((tracker) => {
          const view = instance.view(tracker)
          const { side, stack, scrollPadding } = view.options as StickyOptions
          const { hidden } = view.state as StickyView
          layer.update({ side, stack, scrollPadding, reduced: hidden ? Infinity : 0 })
        }),
        instance.watch((tracker) => {
          // Clearing the option must release its observers even when the bar is already shown.
          void (instance.view(tracker).options as StickyOptions).revealTarget
          layer.refreshSoon()
        }),
        context.onCommit(() => {
          if (options.revealTarget !== undefined && layer.facts) reveal(REASONS.none)
        }),
        addEventListener(element, 'focusout', (event) => {
          if (options.revealTarget === undefined) return
          // After the event, when the document knows where focus went.
          focus.start(0, () => reveal(REASONS.focusOut, event))
        }),
      ]
      return () => {
        disposed = true
        for (const stop of stops) stop()
        unobserve()
        checks.clear()
        focus.clear()
        layer.dispose()
      }
    },
  }
}

const styleOf = ({ offset, availableHeight }: StickyView) =>
  offset === null || availableHeight === null
    ? undefined
    : `${STICKY_OFFSET}: ${px(offset)}; ${STICKY_AVAILABLE_HEIGHT}: ${px(availableHeight)};`

export const stickyPrimitive = /* @__PURE__ */ definePrimitive({
  name: 'sticky',
  options: stickyOptions,
  state: (options) => ({
    stuck: false,
    hidden: (options as StickyOptions).revealTarget !== undefined,
    overflowing: false,
    offset: null as number | null,
    availableHeight: null as number | null,
  }),
  api: (context): StickyApi => createStickyApi(context as never),
  slots: (slot) => ({
    root: slot({
      attrs: {
        'data-side': (_, options) => options.side,
        'data-stuck': (state) => on(state.stuck),
        'data-hidden': (state) => on(state.hidden),
        'data-overflowing': (state) => on(state.overflowing),
        inert: (state) => on(state.hidden),
        style: (state) => styleOf(state),
      },
      bind: (el, part) => part.api.attach(el),
      state: (state, options) => ({
        side: options.side,
        stuck: state.stuck,
        hidden: state.hidden,
        overflowing: state.overflowing,
      }),
    }),
  }),
})

/** The element each part renders as (`scripts/ui/gen-parts.ts`). */
export const stickyTags = { root: 'div' } as const

const length = (description: string) => ({ description, type: 'length' })
const ON_CONTAINER = 'Written on the scroll container, the document element\nfor the page.'

const createStickyDocs = () => ({
  component: 'Sticky',
  source: 'packages/ui-dom/src/sticky.ts',
  parts: {
    Sticky: {
      slot: 'root',
      export: 'Sticky',
      description:
        'An element that its CSS pins to an edge of its scroll container, stacked with the others there.\nRenders a `<div>` element.',
      options: true,
      attributes: {
        'data-side': 'The edge the element holds: `top` or `bottom`.',
        'data-stuck': 'Present while the element is shifted from its place to hold its edge.',
        'data-hidden': 'Present while `revealTarget` keeps the element hidden and `inert`.',
        'data-overflowing':
          'Present when the element is taller than the space the other layers leave.',
      },
      cssVariables: {
        [STICKY_OFFSET]: length('The height the earlier layers of its side cover.'),
        [STICKY_AVAILABLE_HEIGHT]: length(
          "The scroll container's height without the other layers.",
        ),
        [STICKY_COVERED.top]: length(`The height the layers at the top cover now. ${ON_CONTAINER}`),
        [STICKY_COVERED.bottom]: length(
          `The height the layers at the bottom cover now. ${ON_CONTAINER}`,
        ),
        [STICKY_PADDING.top]: length(
          `The scroll padding the layers at the top need, those out of view included. ${ON_CONTAINER}`,
        ),
        [STICKY_PADDING.bottom]: length(
          `The scroll padding the layers at the bottom need, those out of view included. ${ON_CONTAINER}`,
        ),
      },
    },
  },
})

/** The text of the docs data (`scripts/ui/docs/primitive.ts`): what the descriptors cannot hold. */
export const stickyDocs = /* @__PURE__ */ createStickyDocs()

/** The values the server HTML state space renders (`scripts/ui/ssr-html/ssr-html-derive.ts`). */
export const stickySamples = {
  revealTarget: [undefined, null],
}

export const stickyTree: PartTree = {
  component: 'Sticky',
  root: { part: 'Sticky', options: true, children: ['Announcement'] },
}
