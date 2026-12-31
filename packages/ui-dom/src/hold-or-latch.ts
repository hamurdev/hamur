import { isComposingKeyEvent } from '@hamur/ui-core/hotkeys'
import { getHoldEndAction } from '@hamur/ui-core/hold-or-latch'
import type { HoldEndAction, HoldEndCause, HoldInterruptions } from '@hamur/ui-core'
import { addEventListener } from '@hamur/ui-utils/addEventListener'
import { ownerDocument, ownerWindow } from '@hamur/ui-utils/owner'
import { Timeout } from './popups/timeout'

export interface HoldOrLatchParams {
  /** Whether a press can be held; without it every click toggles. */
  enabled: boolean
  /** Whether a press starts the capture now; one that does not is left to its click. */
  canStart: boolean
  /** Whether the capture runs, so a release can end it. */
  active: boolean
  interruptions: HoldInterruptions
  onStart(event: Event): void
  /** The pointer moved by `dx`, `dy` since the press. */
  onMove?: ((dx: number, dy: number, event: PointerEvent) => void) | undefined
  onEnd(action: HoldEndAction, cause: HoldEndCause, event: Event | undefined): void
}

interface Hold {
  since: number
  pointerId?: number
  key?: string
  stop: () => void
}

/**
 * The hold of a button that captures sound (`getHoldEndAction`), by a pointer or by Enter and
 * Space: the press starts the capture, and its release, or what interrupts it, ends the hold. A
 * click with no press behind it, as a screen reader sends, always toggles.
 */
export class HoldOrLatchController {
  private hold: Hold | null = null
  private clickOwner: number | undefined
  /** A legacy MouseEvent without a pointer ID follows the latest primary press. */
  private mousePress: number | undefined
  #ignored = new Map<number, () => void>()
  private stopKeyUp: (() => void) | null = null

  constructor(private readonly getParams: () => HoldOrLatchParams) {}

  isHeld() {
    return this.hold !== null
  }

  pointerDown(event: PointerEvent, button: HTMLElement) {
    if (event.button !== 0) return
    const { clientX, clientY, pointerId } = event
    this.#ignored.get(pointerId)?.()
    if (this.hold) {
      if (pointerId !== this.hold.pointerId) this.#ignorePress(pointerId, button)
      return
    }
    // A slide can lock before release. A different pointer still has its own click.
    this.mousePress = pointerId
    if (this.clickOwner === pointerId) this.clickOwner = undefined
    const params = this.getParams()
    if (!params.enabled || event.defaultPrevented || !params.canStart) return
    this.clickOwner = pointerId
    const doc = ownerDocument(button)
    const own = (next: PointerEvent) => next.pointerId === pointerId
    const stops = [
      // A long press opens the context menu, which takes the pointer away.
      addEventListener(button, 'contextmenu', (next) => next.preventDefault()),
      addEventListener(doc, 'pointermove', (next) => {
        if (own(next))
          this.getParams().onMove?.(next.clientX - clientX, next.clientY - clientY, next)
      }),
      addEventListener(doc, 'pointerup', (next) => own(next) && this.end('release', next), true),
      addEventListener(
        doc,
        'pointercancel',
        (next) => own(next) && this.end('pointercancel', next),
        true,
      ),
      addEventListener(
        button,
        'lostpointercapture',
        (next) => next.target === button && own(next) && this.end('lostpointercapture', next),
        true,
      ),
    ]
    this.begin(event, button, stops, { pointerId })
    try {
      button.setPointerCapture(pointerId)
    } catch {
      // A synthetic pointer is not active, so there is nothing to capture.
    }
  }

  // A competing press may outlive the original hold. Keep only its own release click
  // suppressed, even when it ends after the button has stopped capturing.
  #ignorePress(id: number, button: HTMLElement) {
    const doc = ownerDocument(button)
    const timer = new Timeout()
    const stop = () => {
      timer.clear()
      for (const remove of listeners) remove()
      this.#ignored.delete(id)
    }
    const listeners = [
      addEventListener(
        doc,
        'pointerup',
        (event) => {
          if (event.pointerId === id) timer.start(0, stop)
        },
        true,
      ),
      addEventListener(
        doc,
        'pointercancel',
        (event) => {
          if (event.pointerId === id) stop()
        },
        true,
      ),
      addEventListener(ownerWindow(button), 'blur', stop),
    ]
    this.#ignored.set(id, stop)
  }

  keyDown(event: KeyboardEvent, button: HTMLElement) {
    const params = this.getParams()
    if (!params.enabled || (event.key !== 'Enter' && event.key !== ' ')) return
    if (event.defaultPrevented || isComposingKeyEvent(event)) return
    // The repeats of a held key would press the button again.
    if (event.repeat || this.hold) {
      event.preventDefault()
      return
    }
    this.releaseKeyUp()
    if (event.ctrlKey || event.metaKey || event.altKey || !params.canStart) return
    event.preventDefault()
    const { key } = event
    const stops = [
      addEventListener(
        ownerDocument(button),
        'keyup',
        (next) => {
          if (next.key !== key || (event.code && next.code && event.code !== next.code)) return
          // Without this, Space clicks the button as it comes up.
          next.preventDefault()
          this.releaseKeyUp()
          if (this.hold?.key === key) this.end('release', next)
        },
        true,
      ),
      // A key that comes up in another window sends no `keyup` here.
      addEventListener(ownerWindow(button), 'blur', () => this.releaseKeyUp()),
    ]
    this.stopKeyUp = () => {
      for (const stop of stops) stop()
    }
    this.begin(
      event,
      button,
      [addEventListener(button, 'blur', (next) => this.end('blur', next))],
      { key },
    )
  }

  /** Whether a click toggles: not the one that ends a press which was already acted on. */
  click(event: MouseEvent): boolean {
    if (event.detail === 0) return true
    if ('pointerId' in event && typeof event.pointerId === 'number') {
      const stop = this.#ignored.get(event.pointerId)
      if (stop) {
        stop()
        return false
      }
    }
    if (this.hold) return false
    if (this.clickOwner === undefined) return true
    if (('pointerId' in event ? event.pointerId : this.mousePress) !== this.clickOwner) return true
    this.clickOwner = undefined
    return false
  }

  /** Ends the hold and does what the rule says for `cause`; whether there was one. */
  end(cause: HoldEndCause, event?: Event): boolean {
    const { hold } = this
    if (!hold) return false
    if (cause === 'pointercancel') this.clickOwner = undefined
    this.drop()
    const { active, interruptions, onEnd } = this.getParams()
    const heldFor = performance.now() - hold.since
    onEnd(getHoldEndAction({ cause, heldFor, active, interruptions }), cause, event)
    return true
  }

  /** Forgets the hold: its release does nothing. */
  drop() {
    this.hold?.stop()
    this.hold = null
  }

  dispose() {
    this.drop()
    for (const stop of this.#ignored.values()) stop()
    this.releaseKeyUp()
    this.clickOwner = undefined
  }

  private releaseKeyUp() {
    this.stopKeyUp?.()
    this.stopKeyUp = null
  }

  private begin(
    event: Event,
    button: HTMLElement,
    stops: (() => void)[],
    press: { pointerId?: number; key?: string },
  ) {
    const win = ownerWindow(button)
    stops.push(addEventListener(win, 'blur', (next) => this.end('blur', next)))
    this.hold = {
      since: performance.now(),
      ...press,
      stop: () => {
        for (const stop of stops) stop()
      },
    }
    this.getParams().onStart(event)
  }
}
