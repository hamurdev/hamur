import { eventStage, type HamurEvent } from "../server/event.ts"

export interface NextCall<T> {
  promise: Promise<T>
  noteAnswer(event: HamurEvent, answer: unknown): void
}

/** Observe both outcomes even if middleware returns without awaiting next(). */
export function watchNext<T>(promise: Promise<T>): NextCall<T> {
  let result: { value: T } | "rejected" | undefined
  void promise.then(
    (value) => {
      result = { value }
    },
    () => {
      result = "rejected"
    },
  )
  return {
    promise,
    noteAnswer(event, answer) {
      if (result && result !== "rejected") {
        const { value } = result
        if (Object.is(value, answer)) return
        if (value instanceof Response && answer instanceof Response && value.body && value.body === answer.body) return
      }
      const state = eventStage(event)
      if (state.replacedNext !== "pending") state.replacedNext = result ? "settled" : "pending"
    },
  }
}
