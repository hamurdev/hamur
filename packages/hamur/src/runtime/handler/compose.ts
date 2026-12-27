import type { EventInternals } from "../../server/event.ts"
import { type MaybePromise } from "../../shared/ready.ts"

export type Answer = Response | undefined
export type { MaybePromise }

/** Ends the request with a Response, or lets it go on with undefined. */
export interface BeforeStep<C> {
  name: string
  kind: "before"
  run(ctx: C): MaybePromise<Answer>
}

/** Wraps what follows it. */
export interface AroundStep<C> {
  name: string
  kind: "around"
  run(ctx: C, next: () => MaybePromise<Answer>): MaybePromise<Answer>
}

export type PlanStep<C> = BeforeStep<C> | AroundStep<C>

export interface AnswerStep<C> {
  name: string
  segment: "settle" | "dress" | "hook" | "finish"
  run(ctx: C, response: Response): MaybePromise<Response>
}

/** A caller may drop next(), even when the rest threw before giving it a promise. */
export function nextPromise<T>(state: EventInternals, work: () => MaybePromise<T>): Promise<T> {
  const call = async () => {
    const nested = state.insideNext === true
    state.insideNext = true
    try {
      return work()
    } finally {
      state.insideNext = nested
    }
  }
  const result = call()
  void result.catch(() => {})
  return result
}
