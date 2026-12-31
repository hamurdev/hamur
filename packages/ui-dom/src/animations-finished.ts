function isFiniteAnimation(animation: Animation) {
  const iterations = animation.effect?.getComputedTiming?.().iterations
  return iterations !== Infinity
}

/**
 * Whether `whenAnimationsFinished` waits for the element at all. Without an element, without the
 * Web Animations API, or with animations disabled, it calls back at once, so an adapter can treat
 * the exit as already finished.
 */
export function canAwaitAnimations(element: HTMLElement | null): element is HTMLElement {
  return (
    element != null &&
    typeof element.getAnimations === 'function' &&
    !(globalThis as { BASE_UI_ANIMATIONS_DISABLED?: boolean }).BASE_UI_ANIMATIONS_DISABLED
  )
}

/** Runs `callback` once the element's animations finish, including replacement animations. */
export function whenAnimationsFinished(
  element: HTMLElement,
  callback: () => void,
  signal: AbortSignal | null = null,
) {
  if (!canAwaitAnimations(element)) {
    callback()
    return
  }

  const exec = () => {
    const finished = element
      .getAnimations()
      .filter(isFiniteAnimation)
      .map((animation) => animation.finished)
    Promise.all(finished).then(
      () => {
        if (!signal?.aborted) {
          callback()
        }
      },
      () => {
        if (!signal?.aborted) {
          exec()
        }
      },
    )
  }

  requestAnimationFrame(exec)
}
