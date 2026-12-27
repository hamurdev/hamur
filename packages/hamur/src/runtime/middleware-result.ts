import { eventInternals, type HamurEvent } from "../server/event.ts"
import { callerOf } from "../server/telemetry/request-id.ts"

type Outcome = { value: unknown } | { reason: unknown }

export interface NextCall<T> {
  promise: Promise<T>
  noteAnswer(event: HamurEvent, answer: Outcome): void
}

function sameResult(result: Outcome, answer: Outcome): boolean {
  if ("reason" in result) return "reason" in answer && Object.is(result.reason, answer.reason)
  if ("reason" in answer) return false
  const { value } = result
  if (Object.is(value, answer.value)) return true
  return (
    value instanceof Response &&
    answer.value instanceof Response &&
    value.body !== null &&
    value.body === answer.value.body
  )
}

/** Observe both outcomes even if middleware returns without awaiting next(). */
export function watchNext<T>(promise: Promise<T>): NextCall<T> {
  let result: Outcome | undefined
  void promise.then(
    (value) => {
      result = { value }
    },
    (reason: unknown) => {
      result = { reason }
    },
  )
  return {
    promise,
    noteAnswer(event, answer) {
      if (result && sameResult(result, answer)) return
      let current: HamurEvent | undefined = event
      while (current) {
        const { answer: marks, cacheFork, native } = eventInternals(current)
        if (marks.replacedNext !== "pending") marks.replacedNext = result ? "settled" : "pending"
        if (!cacheFork) break
        // The fork linked its original request to its caller before a handler could replace event.request.
        current = callerOf(native)
      }
    },
  }
}
