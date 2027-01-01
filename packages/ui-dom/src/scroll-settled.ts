import { addEventListener } from '@hamur/ui-utils/addEventListener'
import { AnimationFrame } from '@hamur/ui-utils/useAnimationFrame'
import { Timeout } from './popups/timeout'
import { scrollTarget, watchScroll } from './scroll-direction'

/** The ms without a `scroll` event after which a scroll has settled where no `scrollend` tells. */
export const SCROLL_SETTLED_TIMEOUT = 100

// Firefox reports a smooth scroll of a busy page with gaps longer than the timeout.
const LOST_SCROLL_END_TIMEOUT = 1000

export interface ScrollSettledWatch {
  /** A scroll may be about to start: settles after the timeout too, when nothing scrolls. */
  expect(): void
  dispose(): void
}

/**
 * Calls `onSettled` each time a scroll of `scroller` has ended: with its `scrollend`, else once no
 * `scroll` came for the timeout. After `expect()` it can also be told before a scroll that starts
 * late.
 */
export function watchScrollSettled(
  scroller: Element,
  onSettled: (event?: Event) => void,
): ScrollSettledWatch {
  return watchScrollActivity(scroller, onSettled)
}

/** Tracks motion and settlement through one subscription to the scroller. */
export function watchScrollActivity(
  scroller: Element,
  onSettled: (event?: Event) => void,
  onScroll?: (event: Event) => void,
): ScrollSettledWatch {
  const target = scrollTarget(scroller)
  const hasScrollEnd = 'onscrollend' in target
  const quiet = new Timeout()
  const frame = new AnimationFrame()
  const idle = 0
  const expected = 1
  const scrolling = 2
  const timedOut = 3
  const disposed = 4
  let state = idle

  const cancel = () => {
    quiet.clear()
    frame.cancel()
  }
  const settle = (event?: Event) => {
    if (state >= timedOut) return
    state = !event && state === scrolling ? timedOut : idle
    cancel()
    onSettled(event)
  }
  // A frame later: after a long task the timer is due before the frame that starts the scroll.
  const wait = (timeout = SCROLL_SETTLED_TIMEOUT) => {
    cancel()
    quiet.start(timeout, () => frame.request(settle))
  }

  const stopScroll = watchScroll(scroller, (event) => {
    if (hasScrollEnd && state !== expected && state !== scrolling) {
      state = idle
    } else {
      state = scrolling
      wait(hasScrollEnd ? LOST_SCROLL_END_TIMEOUT : SCROLL_SETTLED_TIMEOUT)
    }
    onScroll?.(event)
  })
  const stopEnd = addEventListener(target, 'scrollend', settle)
  return {
    expect() {
      if (state === disposed || state === scrolling) return
      state = expected
      wait()
    },
    dispose() {
      if (state === disposed) return
      state = disposed
      cancel()
      stopScroll()
      stopEnd()
    },
  }
}
