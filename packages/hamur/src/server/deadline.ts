import { createError, type HamurError } from "../app/error.ts"
import { eventInternals, type HamurEvent } from "./event.ts"

/** The request's `timeout`, armed by a route rule and re-armed by the handler's own value. */
export class Deadline {
  readonly error = createError({ status: 504 })
  /** Rejects with `error` at the deadline. */
  readonly expired: Promise<never>
  passed = false
  timer: ReturnType<typeof setTimeout> | undefined = undefined
  readonly signal: AbortSignal
  readonly #expire: (error: HamurError) => void
  readonly #controller = new AbortController()

  constructor(request: Request) {
    const { promise, reject } = Promise.withResolvers<never>()
    promise.catch(() => {})
    this.signal = AbortSignal.any([request.signal, this.#controller.signal])
    this.expired = promise
    this.#expire = reject
  }

  /** `seconds` from now; a deadline that already passed stays passed. */
  arm(seconds: number): void {
    if (this.passed) return
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.#pass(), seconds * 1000)
    ;(this.timer as { unref?: () => void }).unref?.()
  }

  #pass(): void {
    this.passed = true
    this.#expire(this.error)
    this.#controller.abort(this.error)
  }
}

/** The deadline of the request is `seconds` from now. */
export function armDeadline(event: HamurEvent, seconds: number): void {
  const state = eventInternals(event)
  state.deadline ??= new Deadline(event.request)
  state.deadline.arm(seconds)
}

/** The answer is done: the deadline no longer runs. */
export function clearDeadline(event: HamurEvent): void {
  clearTimeout(eventInternals(event).deadline?.timer)
}

/** A JSON-RPC call follows the peer's lifetime, even after the upgrade deadline has ended. */
export function requestSignal(event: HamurEvent): AbortSignal {
  const { socketSignal, deadline } = eventInternals(event)
  return socketSignal ?? deadline?.signal ?? event.request.signal
}

/** `work`, or the 504 when the deadline passes first, which cancels the body of a `Response` that comes later; `work` as it is when no deadline is armed. */
export function withinDeadline<T>(event: HamurEvent, work: Promise<T>): Promise<T> {
  const deadline = eventInternals(event).deadline
  if (!deadline) return work
  const first = Promise.race([work, deadline.expired])
  first.catch((error: unknown) => {
    if (error === deadline.error) void work.then(discard, () => {})
  })
  return first
}

export function discard(late: unknown): void {
  if (late instanceof Response) void late.body?.cancel().catch(() => {})
}

/** True for the 504 the event's deadline answered with. */
export function isDeadlineError(event: HamurEvent, error: unknown): boolean {
  return error !== undefined && eventInternals(event).deadline?.error === error
}

/** `body`, errored and its source cancelled at the deadline; the deadline is cleared when the body ends. */
export function deadlineBody(event: HamurEvent, body: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  const deadline = eventInternals(event).deadline!
  const reader = body.getReader()
  let ended = false
  const end = () => {
    ended = true
    clearDeadline(event)
  }
  return new ReadableStream<Uint8Array>({
    start(controller) {
      void deadline.expired.catch((error: HamurError) => {
        if (ended) return
        end()
        controller.error(error)
        void reader.cancel(error).catch(() => {})
      })
    },
    async pull(controller) {
      let chunk: Awaited<ReturnType<typeof reader.read>>
      try {
        chunk = await reader.read()
      } catch (cause) {
        if (ended) return
        end()
        throw cause
      }
      if (ended) return
      if (chunk.done) {
        end()
        controller.close()
      } else controller.enqueue(chunk.value)
    },
    cancel(reason) {
      end()
      return reader.cancel(reason)
    },
  })
}
