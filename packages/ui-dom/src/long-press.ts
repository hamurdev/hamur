import { isComposingKeyEvent } from '@hamur/ui-core/hotkeys'
import { ownerDocument, ownerWindow } from '@hamur/ui-utils/owner'
import { contains, getTarget } from '@hamur/ui-utils/shadowDom'
import { Timeout } from './popups/timeout'
import { isTouchLikePointerType } from './press-and-hold'

export const LONG_PRESS_DELAY = 500
export const LONG_PRESS_MOVE_TOLERANCE = 10
/** How long after its pointer went up a press still answers for a `click` and a `contextmenu`. */
const AFTERMATH_DURATION = 500

const DEFAULT_POINTER_TYPES: readonly string[] = ['touch', 'pen']

export type LongPressState = 'idle' | 'pressing' | 'held'

export type LongPressEndReason = 'release' | 'move' | 'scroll' | 'multi-touch' | 'cancel'

export interface LongPressDetails {
  /** Where the pointer went down, in client coordinates. */
  x: number
  y: number
  pointerType: string
  /** The `pointerdown`, or the platform's `contextmenu` when that came before the delay. */
  event: PointerEvent | MouseEvent
}

export interface LongPressEndDetails {
  reason: LongPressEndReason
  /** Whether the press lasted long enough. */
  held: boolean
  /** Whether the pointer was released over the element; `false` for every other reason. */
  inside: boolean
  event: Event | undefined
}

export interface LongPressParams {
  element: Element | null
  disabled?: boolean | undefined
  /** How long the pointer stays down, in ms. @default 500 */
  delay?: number | undefined
  /** The distance in px the pointer may move before the delay. @default 10 */
  moveTolerance?: number | undefined
  /** @default ['touch', 'pen'] */
  pointerTypes?: readonly string[] | undefined
  onPressStart?: ((details: LongPressDetails) => void) | undefined
  /** Called once per press. */
  onLongPress: (details: LongPressDetails) => void
  /** Called once per started press, held or not. */
  onPressEnd?: ((details: LongPressEndDetails) => void) | undefined
}

/** A native `pointerdown`, or a framework's event wrapping one. */
export type LongPressEventLike = PointerEvent | { readonly nativeEvent: PointerEvent }

interface Press {
  readonly down: PointerEvent
  readonly document: Document
  readonly element: Element
  readonly listeners: AbortController
  held: boolean
}

type GestureParams = Omit<LongPressParams, 'onPressStart' | 'onLongPress' | 'onPressEnd'>

interface GestureCallbacks<P> {
  onPressStart(params: P, down: PointerEvent): void
  onLongPress(params: P, down: PointerEvent, event: MouseEvent): void
  onPressEnd(params: P, press: Press, reason: LongPressEndReason, event?: Event): void
}

const pressDetails = (down: PointerEvent, event: PointerEvent | MouseEvent) => ({
  x: down.clientX,
  y: down.clientY,
  pointerType: down.pointerType,
  event,
})

const distance = (down: PointerEvent, event: MouseEvent) =>
  Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY)

const claimedPresses = new WeakSet<Event>()
const pressContextMenus = new WeakSet<Event>()

function takeContextMenu(event: Event) {
  event.preventDefault()
  pressContextMenus.add(event)
}

/** Whether a `click` or `contextmenu` comes from the pointer that `down` pressed. */
function isSamePointer(
  down: PointerEvent,
  event: MouseEvent,
  tolerance = LONG_PRESS_MOVE_TOLERANCE,
) {
  const { pointerType, pointerId } = event as PointerEvent
  if (pointerType !== undefined) {
    return (
      pointerType === down.pointerType &&
      (!pointerId || !down.pointerId || pointerId === down.pointerId)
    )
  }
  // Older browsers send a `MouseEvent`, which does not name its pointer.
  return event.type === 'click' || distance(down, event) <= tolerance
}

function isPointInside(element: Element, event: PointerEvent) {
  const rect = element.getBoundingClientRect()
  return (
    event.clientX >= rect.left &&
    event.clientX <= rect.right &&
    event.clientY >= rect.top &&
    event.clientY <= rect.bottom
  )
}

/**
 * One action after a pointer stays down for `delay`. The innermost controller takes the press. It
 * listens on the document only from `pointerdown` until shortly after the pointer went up, for the
 * `click` and the `contextmenu` that belong to the press.
 */
export class LongPressGesture<P extends GestureParams> {
  readonly #timeout = new Timeout()
  #press: Press | null = null
  #aftermath: AbortController | null = null
  readonly #aftermathTimeout = new Timeout()
  #menuKey = false

  #trackKey = (event: KeyboardEvent) => {
    this.#menuKey = event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')
  }

  #matchesMenu(down: PointerEvent, event: MouseEvent) {
    const keyboard = this.#menuKey
    this.#menuKey = false
    return (
      (!keyboard || (event as PointerEvent).pointerType !== undefined) &&
      isSamePointer(down, event, this.getParams().moveTolerance)
    )
  }

  constructor(
    private readonly getParams: () => P,
    private readonly callbacks: GestureCallbacks<P>,
  ) {}

  get state(): LongPressState {
    if (!this.#press) {
      return 'idle'
    }
    return this.#press.held ? 'held' : 'pressing'
  }

  onPointerDown = (eventLike: LongPressEventLike) => {
    const event = 'nativeEvent' in eventLike ? eventLike.nativeEvent : eventLike
    const params = this.getParams()
    if (
      params.disabled ||
      !params.element ||
      event.defaultPrevented ||
      event.button !== 0 ||
      !event.isPrimary ||
      !(params.pointerTypes ?? DEFAULT_POINTER_TYPES).includes(event.pointerType) ||
      claimedPresses.has(event)
    ) {
      return
    }
    claimedPresses.add(event)
    this.#menuKey = false
    this.#end('cancel', event)
    this.#clearAftermath()

    const doc = ownerDocument(params.element)
    const press: Press = {
      down: event,
      document: doc,
      element: params.element,
      listeners: new AbortController(),
      held: false,
    }
    this.#press = press
    this.#listen(press)
    this.#timeout.start(params.delay ?? LONG_PRESS_DELAY, () => this.#hold(event))
    this.callbacks.onPressStart(params, event)
  }

  /** Ends the press, such as when the control becomes disabled. */
  cancel = () => {
    this.#end('cancel', undefined)
  }

  dispose() {
    this.cancel()
    this.#clearAftermath()
  }

  #listen(press: Press) {
    const { document: doc, element, down } = press
    const { signal } = press.listeners
    const touchLike = isTouchLikePointerType(down.pointerType)
    const capture = { capture: true, signal }

    doc.addEventListener(
      'pointermove',
      (event) => {
        if (press.held || event.pointerId !== down.pointerId) {
          return
        }
        if (distance(down, event) > (this.getParams().moveTolerance ?? LONG_PRESS_MOVE_TOLERANCE)) {
          this.#abandon('move', event)
        }
      },
      capture,
    )
    doc.addEventListener(
      'pointerup',
      (event) => {
        if (event.pointerId === down.pointerId) {
          this.#end('release', event)
        }
      },
      capture,
    )
    doc.addEventListener(
      'pointercancel',
      (event) => {
        if (event.pointerId === down.pointerId) {
          this.#end('cancel', event)
        }
      },
      capture,
    )
    doc.addEventListener(
      'pointerdown',
      (event) => {
        if (event.isPrimary && event.pointerType === down.pointerType) {
          // A new first pointer of the same type: the release of this one got lost.
          this.#end('cancel', event)
        } else if (!press.held) {
          this.#abandon('multi-touch', event)
        }
      },
      capture,
    )
    doc.addEventListener(
      'scroll',
      (event) => {
        const target = getTarget(event)
        if (!press.held && (target === doc || contains(target as Element | null, element))) {
          this.#abandon('scroll', event)
        }
      },
      { ...capture, passive: true },
    )
    doc.addEventListener(
      'contextmenu',
      (event) => {
        if (!touchLike) {
          this.#end('cancel', event)
        } else if (!press.held && this.#matchesMenu(down, event)) {
          takeContextMenu(event)
          this.#hold(event)
        } else if (!press.held) {
          this.#abandon('cancel', event)
        }
      },
      capture,
    )
    doc.addEventListener(
      'selectstart',
      (event) => {
        if ((touchLike || press.held) && contains(element, getTarget(event) as Element | null)) {
          event.preventDefault()
        }
      },
      capture,
    )
    doc.addEventListener(
      'keydown',
      (event) => {
        this.#trackKey(event)
        if (event.key !== 'Escape' || event.defaultPrevented || isComposingKeyEvent(event)) {
          return
        }
        if (press.held) {
          // What the hold opened closes on this key itself.
          this.#end('cancel', event)
          return
        }
        event.preventDefault()
        event.stopPropagation()
        this.#abandon('cancel', event)
      },
      capture,
    )
    doc.addEventListener(
      'visibilitychange',
      (event) => {
        if (doc.visibilityState === 'hidden') {
          this.#end('cancel', event)
        }
      },
      { signal },
    )
    ownerWindow(element).addEventListener('blur', (event) => this.#end('cancel', event), { signal })
    if (down.pointerType === 'touch') {
      // Only a listener that was there when the touch began can stop the scroll after the hold.
      let identifier: number | undefined
      doc.addEventListener(
        'touchstart',
        (event) => {
          identifier = event.changedTouches[0]?.identifier
        },
        { ...capture, once: true },
      )
      doc.addEventListener(
        'touchmove',
        (event) => {
          if (!press.held || !event.cancelable) return
          const matches =
            identifier === undefined
              ? contains(element, getTarget(event) as Element | null)
              : Array.from(event.changedTouches).some((touch) => touch.identifier === identifier)
          if (matches) event.preventDefault()
        },
        { ...capture, passive: false },
      )
    }
  }

  #hold(event: PointerEvent | MouseEvent) {
    const press = this.#press
    if (!press || press.held) {
      return
    }
    const params = this.getParams()
    if (params.disabled) {
      this.#end('cancel', undefined)
      return
    }
    this.#timeout.clear()
    press.held = true
    this.#watchAftermath(press, true)
    this.callbacks.onLongPress(params, press.down, event)
  }

  /** Ends a press while its pointer may still be down: the platform's long press must not follow. */
  #abandon(reason: LongPressEndReason, event: Event) {
    const press = this.#press
    if (press && !press.held && isTouchLikePointerType(press.down.pointerType)) {
      this.#watchAftermath(press, false)
    }
    this.#end(reason, event)
  }

  #end(reason: LongPressEndReason, event: Event | undefined) {
    const press = this.#press
    if (!press) {
      return
    }
    this.#press = null
    this.#timeout.clear()
    press.listeners.abort()
    this.callbacks.onPressEnd(this.getParams(), press, reason, event)
  }

  #watchAftermath({ document: doc, down }: Press, swallowClick: boolean) {
    this.#clearAftermath()
    const aftermath = new AbortController()
    this.#aftermath = aftermath
    const options = { capture: true, signal: aftermath.signal }
    let isDown = true
    const handleRelease = (event: PointerEvent) => {
      if (event.pointerId === down.pointerId) {
        isDown = false
        this.#aftermathTimeout.start(AFTERMATH_DURATION, this.#clearAftermath)
      }
    }
    doc.addEventListener('keydown', this.#trackKey, options)
    doc.addEventListener('pointerup', handleRelease, options)
    doc.addEventListener('pointercancel', handleRelease, options)
    doc.addEventListener(
      'contextmenu',
      (event) => {
        if (this.#matchesMenu(down, event)) {
          takeContextMenu(event)
        }
      },
      options,
    )
    if (swallowClick) {
      const handleClick = (event: MouseEvent) => {
        // A keyboard, a screen reader or a script clicks without a press.
        if (event.detail === 0 || !isSamePointer(down, event)) {
          return
        }
        event.preventDefault()
        event.stopImmediatePropagation()
        doc.removeEventListener('click', handleClick, options)
      }
      doc.addEventListener('click', handleClick, options)
    }
    doc.addEventListener(
      'pointerdown',
      (event) => {
        if (event.isPrimary && (!isDown || event.pointerType === down.pointerType)) {
          this.#clearAftermath()
        }
      },
      options,
    )
  }

  #clearAftermath = () => {
    this.#aftermathTimeout.clear()
    this.#aftermath?.abort()
    this.#aftermath = null
  }
}

/** Also tracks presses that the trigger's content kept for itself. */
export class LongPressController extends LongPressGesture<LongPressParams> {
  #lastDown: PointerEvent | null = null

  constructor(read: () => LongPressParams) {
    super(read, {
      onPressStart: (params, down) => params.onPressStart?.(pressDetails(down, down)),
      onLongPress: (params, down, event) => params.onLongPress(pressDetails(down, event)),
      onPressEnd: (params, press, reason, event) =>
        params.onPressEnd?.({
          reason,
          held: press.held,
          inside: reason === 'release' && isPointInside(press.element, event as PointerEvent),
          event,
        }),
    })
  }

  /**
   * For a listener on the window, which the event reaches after every handler of the element: sees the
   * presses its content keeps for itself too.
   */
  trackPointerDown(event: PointerEvent) {
    this.#lastDown = event.button === 0 && isTouchLikePointerType(event.pointerType) ? event : null
  }

  /** Whether a `contextmenu` belongs to a press a controller handled or the content kept. */
  ignoresContextMenu(event: MouseEvent) {
    const down = this.#lastDown
    return (
      pressContextMenus.has(event) ||
      (down !== null && !claimedPresses.has(down) && isSamePointer(down, event))
    )
  }
}
