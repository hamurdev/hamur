import { getComputedStyle } from '@floating-ui/utils/dom'
import { REASONS } from '@hamur/ui-core/events'
import { STICKY_FOCUS_PADDING, STICKY_PADDING } from '@hamur/ui-core/sticky'
import {
  createActiveSectionPin,
  getActiveSection,
  getActiveSectionPosition,
  isActiveSectionPushed,
  resolveScrollInset,
  scrollActiveSectionPin,
  settleActiveSectionPin,
} from '@hamur/ui-core/active-section'
import type { ActiveSectionPin, ActiveSectionScroll } from '@hamur/ui-core'
import { resolveScrollPadding } from './scroll-anchoring'
import { addEventListener } from '@hamur/ui-utils/addEventListener'
import { ownerDocument, ownerWindow } from '@hamur/ui-utils/owner'
import { getTarget } from '@hamur/ui-utils/shadowDom'
import { AnimationFrame } from '@hamur/ui-utils/useAnimationFrame'
import { scrollToInstantly } from './follow'
import { isInteractiveElement, isTypeableElement } from './popups/element'
import { isPageScroller } from './scroll-direction'
import { watchScrollActivity } from './scroll-settled'
import type { ScrollSettledWatch } from './scroll-settled'
import { findScrollableAncestor } from './scrollable'

export interface ActiveSectionTarget {
  readonly id: string
  readonly element: Element
  /**
   * The px from the start of the scroll content to the target, for one that can be out of the page (a
   * virtualized group); `element` is then its scroll container.
   */
  readonly offset?: number | undefined
  /** Brings a target with an `offset` under the scroll padding, at once, in place of the tracker. */
  scrollTo?(scrollPadding: number): void
}

export type ActiveSectionReason =
  | typeof REASONS.initial
  | typeof REASONS.scroll
  | typeof REASONS.linkPress
  | typeof REASONS.hashChange

export interface ActiveSectionChange<Reason extends string = ActiveSectionReason> {
  readonly reason: Reason
  readonly event?: Event | undefined
  readonly trigger?: Element | undefined
}

type ReadReason = typeof REASONS.initial | typeof REASONS.scroll

export interface ActiveSectionOptions<Reason extends string = ActiveSectionReason> {
  /** Whether the owner holds the targets, so its height tells nothing of what its mark moved. */
  readonly ownsTargets?: boolean | undefined
  /** The targets, looked up at each reading; one that is not in the page is left out. */
  getTargets(): readonly ActiveSectionTarget[]
  /** Another section is current, or none for `null`. Not called before a first target is found. */
  onChange(id: string | null, change: ActiveSectionChange<Reason | ReadReason>): void
  /** The scroll of a jump has ended, or the reader took over. */
  onPinSettled?(): void
}

export interface ActiveSectionTracker<Reason extends string = ActiveSectionReason> {
  /** The section whose jump is waiting for its target or for scrolling to settle. */
  readonly pendingId: string | undefined
  /**
   * Holds the target of a jump as the current section until the next scroll after it. Without
   * `held`, only if the scroll ends where a jump to it does. One that is not in the page yet is
   * awaited until the reader scrolls.
   */
  pin(id: string, change: ActiveSectionChange<Reason>, held?: boolean): void
  /**
   * Scrolls the container, and nothing around it, to a target at once and pins it. `false` for one
   * that is not in the page.
   */
  jump(id: string, change: ActiveSectionChange<Reason>): boolean
  /**
   * Remembers the scroll position and the pin; the returned function puts both back. `restore`
   * replaces the write of the position, for a container whose content changes size with it.
   */
  save(restore?: () => void): (change: ActiveSectionChange<Reason>) => void
  /** Lets go of the pin and reads again. */
  release(change: ActiveSectionChange<Reason>): void
  /** Reads again, now: for a change no scroll, resize or new element tells of. */
  refresh(): void
  /** As `refresh`, in the next frame, once for every call before it. */
  refreshSoon(): void
  dispose(): void
}

const SCROLL_KEYS = new Set(['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' '])

const isVisible = (element: Element) => element.checkVisibility?.() ?? true

function readScrollPadding(scroller: Element) {
  const style = getComputedStyle(scroller)
  // Sticky drops the padding while focus is in a layer, as it is in a list inside one.
  const isDropped = style.getPropertyValue(STICKY_FOCUS_PADDING).trim() !== ''
  return resolveScrollPadding(
    isDropped ? style.getPropertyValue(STICKY_PADDING.top) : (style.scrollPaddingTop ?? ''),
    scroller.clientHeight,
  )
}

/** Gives the scroll position a jump to an element asks for, with one reading of the scroller. */
function createPositions(scroller: HTMLElement, { scrollTop }: ActiveSectionScroll) {
  const isPage = isPageScroller(scroller)
  const rect = scroller.getBoundingClientRect()
  const scale = (!isPage && scroller.offsetHeight && rect.height / scroller.offsetHeight) || 1
  const portTop = isPage ? 0 : rect.top + scroller.clientTop * scale
  const scrollPadding = readScrollPadding(scroller)
  return ({ element, offset }: ActiveSectionTarget) =>
    offset === undefined
      ? getActiveSectionPosition({
          top: (element.getBoundingClientRect().top - portTop) / scale,
          scrollTop,
          scrollPadding,
          scrollMargin: resolveScrollInset(getComputedStyle(element).scrollMarginTop ?? '', 0),
        })
      : offset - scrollPadding
}

type AnyChange = ActiveSectionChange<string>

class Tracker implements ActiveSectionTracker<string> {
  readonly #doc: Document
  readonly #win: Window & typeof globalThis
  readonly #frame = new AnimationFrame()
  #scroller: HTMLElement | undefined
  #settled: ScrollSettledWatch | undefined
  #resizes: ResizeObserver | undefined
  #observed = new Set<Element>()
  #stops: (() => void)[] = []
  #inputStops: (() => void)[] = []
  #pinned: ActiveSectionPin | null = null
  #awaited: { id: string; change: AnyChange; held: boolean } | undefined
  /** What was last reported; `undefined` before the first target. */
  #reported: string | null | undefined
  /** Where the reported target and how tall the owner was before the report could change them. */
  #mark = { position: 0, height: 0 }
  #scrollTop = 0
  #scrollHeight = 0

  readonly #owner: HTMLElement
  readonly #options: ActiveSectionOptions<string>

  constructor(owner: HTMLElement, options: ActiveSectionOptions<string>) {
    this.#owner = owner
    this.#options = options
    this.#doc = ownerDocument(owner)
    this.#win = ownerWindow(owner) as Window & typeof globalThis
  }

  get pendingId() {
    return this.#awaited?.id ?? (this.#pinned?.settled ? undefined : this.#pinned?.id)
  }

  pin(id: string, change: AnyChange, held = false) {
    // The `popstate` and the `hashchange` of a press come after it.
    if (!held) {
      if (this.#pinned?.id === id && !this.#pinned.settled) return
      if (this.#awaited?.id === id && this.#awaited.held) return
    }
    const targets = this.#options.getTargets()
    const target = targets.find((each) => each.id === id)
    if (!target || !isVisible(target.element)) {
      this.#endPin(null)
      // The first reading can redirect the jump or dispose the tracker.
      this.#awaited = { id, change, held }
      this.#read(change)
      if (this.#awaited) this.#watchInput()
      return
    }
    this.#awaited = undefined
    this.#follow(targets)
    const scroll = this.#getScroll()
    this.#pinned = createActiveSectionPin(id, held, scroll)
    this.#settled!.expect()
    this.#watchInput()
    // A press asks again for a section whose change was canceled.
    this.#report(id, change, createPositions(this.#scroller!, scroll)(target), true)
  }

  jump(id: string, change: AnyChange) {
    const targets = this.#options.getTargets()
    const target = targets.find((each) => each.id === id)
    if (!target || !isVisible(target.element)) return false
    this.#follow(targets)
    const scroller = this.#scroller!
    if (target.scrollTo) target.scrollTo(readScrollPadding(scroller))
    else scrollToInstantly(scroller, createPositions(scroller, this.#getScroll())(target))
    this.pin(id, change, true)
    return true
  }

  save(restore?: () => void) {
    this.#follow(this.#options.getTargets())
    const awaited = this.#awaited
    const pinned = awaited ?? this.#pinned
    const scroller = this.#scroller!
    const { scrollTop } = scroller
    return (change: AnyChange) => {
      if (restore) restore()
      else scrollToInstantly(scroller, scrollTop)
      this.#endPin(null)
      if (pinned && (awaited || this.#options.getTargets().some(({ id }) => id === pinned.id)))
        this.pin(pinned.id, change, pinned.held)
      else this.#read(change)
    }
  }

  release(change: AnyChange) {
    if (!this.#pinned && !this.#awaited) return
    this.#endPin(null)
    this.#read(change)
  }

  refresh() {
    this.#read({ reason: REASONS.scroll })
  }

  refreshSoon() {
    this.#frame.request(() => this.refresh())
  }

  dispose() {
    this.#frame.cancel()
    this.#endPin(null)
    this.#disconnect()
  }

  #getScroll(): ActiveSectionScroll {
    const { scrollTop, clientHeight, scrollHeight } = this.#scroller!
    return { scrollTop, clientHeight, scrollHeight }
  }

  #report(id: string | null, change: AnyChange, position = 0, isForced = false) {
    if (id === this.#reported && !isForced) return
    const isFirst = this.#reported === undefined
    if (isFirst && id === null) return
    this.#reported = id
    this.#mark = { position, height: this.#owner.offsetHeight }
    this.#options.onChange(
      id,
      isFirst && change.reason === REASONS.scroll ? { reason: REASONS.initial } : change,
    )
  }

  #read(change: AnyChange) {
    const targets = this.#options.getTargets()
    const previous = this.#scroller
    this.#follow(targets)
    const pinned = this.#pinned
    const scroll = this.#getScroll()
    const moved = scroll.scrollTop - this.#scrollTop
    const anchored = this.#scrollHeight !== scroll.scrollHeight
    this.#scrollHeight = scroll.scrollHeight
    this.#scrollTop = scroll.scrollTop
    // A refresh can see the reader's move before the scroll event. A fragment alone
    // may scroll the page before its target finishes mounting.
    if (this.#awaited?.held && moved && !anchored && previous === this.#scroller) this.#endPin(null)
    const awaited = this.#awaited
    if (
      awaited &&
      targets.some((target) => target.id === awaited.id && isVisible(target.element))
    ) {
      this.pin(awaited.id, awaited.change, awaited.held)
      return
    }
    const target = pinned && targets.find((each) => each.id === pinned.id)
    if (target && (!pinned.settled || isVisible(target.element))) {
      if (scroll.scrollHeight !== pinned.scrollHeight) {
        this.#pinned = scrollActiveSectionPin(pinned, scroll)
      }
      return
    }
    if (pinned) this.#endPin(null)
    const visible = targets.filter((each) => isVisible(each.element))
    if (visible.length === 0) {
      this.#report(null, change)
      return
    }
    const getPosition = createPositions(this.#scroller!, scroll)
    const positions = visible.map(getPosition)
    const index = getActiveSection(positions, scroll)
    const last = visible.findIndex((each) => each.id === this.#reported)
    // The reader's own way to a section always counts.
    if (
      !this.#options.ownsTargets &&
      last !== -1 &&
      (positions[index] - positions[last]) * moved <= 0
    ) {
      const shift = positions[last] - this.#mark.position
      const growth = this.#owner.offsetHeight - this.#mark.height
      if (isActiveSectionPushed(positions, last, shift, growth, scroll)) return
    }
    this.#report(visible[index].id, change, positions[index])
  }

  #handleScroll = (event: Event) => {
    if (this.#pinned) this.#pinned = scrollActiveSectionPin(this.#pinned, this.#getScroll())
    if (this.#pinned) this.#scrollTop = this.#scroller!.scrollTop
    else this.#read({ reason: REASONS.scroll, event })
  }

  #handleSettled = () => {
    const pinned = this.#pinned
    if (!pinned || pinned.settled) return
    const target = this.#options.getTargets().find(({ id }) => id === pinned.id)
    const scroll = this.#getScroll()
    const next =
      target && isVisible(target.element)
        ? settleActiveSectionPin(pinned, createPositions(this.#scroller!, scroll)(target), scroll)
        : null
    if (next && !next.settled) {
      this.#pinned = next
      this.#settled!.expect()
      return
    }
    this.#endPin(next)
    if (!next) this.refresh()
  }

  #endPin(next: ActiveSectionPin | null) {
    const isMoving = this.pendingId !== undefined
    this.#pinned = next
    this.#awaited = undefined
    for (const stop of this.#inputStops.splice(0)) stop()
    if (isMoving) this.#options.onPinSettled?.()
  }

  /** While a jump runs or is to come, the reader's own scrolling takes over at once. */
  #watchInput() {
    if (this.#inputStops.length > 0) return
    const scroller = this.#scroller!
    const target: EventTarget = isPageScroller(scroller) ? this.#win : scroller
    const release = (event: Event) => this.release({ reason: REASONS.scroll, event })
    const scrollBy = (event: Event) => {
      if (event.defaultPrevented || (event.type === 'wheel' && (event as WheelEvent).ctrlKey))
        return
      const isInner = findScrollableAncestor(getTarget(event), scroller, 'vertical') !== null
      if (!isInner) release(event)
      // At the end of its range it scrolls this one, so the jump may not arrive.
      else if (this.#pinned) this.#pinned = { ...this.#pinned, held: false }
    }
    this.#inputStops = [
      addEventListener(target, 'wheel', scrollBy, { passive: true }),
      addEventListener(target, 'touchstart', scrollBy, { passive: true }),
      // The scrollbar is no element of its own: a press on it is one on the scroller.
      addEventListener(target, 'pointerdown', (event) => {
        if (getTarget(event) === scroller) release(event)
      }),
      addEventListener(target, 'keydown', (event) => {
        const { key, defaultPrevented } = event as KeyboardEvent
        const focused = getTarget(event) as Element | null
        if (defaultPrevented || !SCROLL_KEYS.has(key) || isTypeableElement(focused)) return
        // Space presses a button.
        if (key !== ' ' || !isInteractiveElement(focused)) scrollBy(event)
      }),
    ]
  }

  /** Follows the nearest scroll container of the first target, else the page's. */
  #follow(targets: readonly ActiveSectionTarget[]) {
    const doc = this.#doc
    const win = this.#win
    const page = (doc.scrollingElement ?? doc.documentElement) as HTMLElement
    const first = targets.find((target) => isVisible(target.element)) ?? targets[0]
    const scroller = (first && findScrollableAncestor(first.element, page, 'vertical')) ?? page
    // One that does not overflow yet scrolls nothing, but can once its content grows.
    const container =
      (first && findScrollableAncestor(first.element, page, 'vertical', true)) ?? scroller
    if (scroller === this.#scroller) {
      this.#observe(container)
      return
    }
    this.#disconnect()
    this.#scroller = scroller
    const refreshSoon = () => this.refreshSoon()
    this.#settled = watchScrollActivity(scroller, this.#handleSettled, this.#handleScroll)
    this.#stops = [addEventListener(win, 'resize', refreshSoon)]
    if (win.MutationObserver) {
      const mutations = new win.MutationObserver(refreshSoon)
      // The scroll padding is a style of the scroller: Sticky's changes with the layers.
      mutations.observe(scroller, { attributeFilter: ['class', 'style'] })
      // Targets come and go anywhere, also without a change of any size.
      for (const root of new Set([doc, this.#owner.getRootNode()])) {
        mutations.observe(root, { childList: true, subtree: true, attributeFilter: ['id'] })
      }
      this.#stops.push(() => mutations.disconnect())
    }
    if (win.ResizeObserver) this.#resizes = new win.ResizeObserver(refreshSoon)
    this.#observe(container)
    if (this.#inputStops.length > 0) {
      for (const stop of this.#inputStops.splice(0)) stop()
      this.#settled.expect()
      this.#watchInput()
    }
  }

  #observe(container: HTMLElement) {
    const resizes = this.#resizes
    const observed = this.#observed
    const scroller = this.#scroller
    if (!resizes) return
    const next = new Set<Element>([scroller!, container, ...container.children])
    for (const element of observed) if (!next.has(element)) resizes.unobserve(element)
    for (const element of next) if (!observed.has(element)) resizes.observe(element)
    this.#observed = next
  }

  #disconnect() {
    for (const stop of this.#stops.splice(0)) stop()
    this.#settled?.dispose()
    this.#resizes?.disconnect()
    this.#settled = undefined
    this.#resizes = undefined
    this.#observed.clear()
    this.#scroller = undefined
  }
}

/**
 * Tells which of the targets the reader is at, in the scroll container of the first of them. It
 * scrolls only in `jump` and in what `save` returns: another jump is the browser's, or the caller's,
 * who pins its target.
 */
export function trackActiveSection<Reason extends string = ActiveSectionReason>(
  owner: HTMLElement,
  options: ActiveSectionOptions<Reason>,
): ActiveSectionTracker<Reason> {
  return new Tracker(owner, options as ActiveSectionOptions<string>)
}
