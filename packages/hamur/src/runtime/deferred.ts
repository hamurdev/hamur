import { createError } from "../app/error.ts"
import { deferredEntries, isHeld, markHeld, markSettled, settledOf, type Settled } from "../shared/deferred.ts"
import { formatPath } from "../shared/stringify.ts"

const DEFERRED_TIMEOUT_MESSAGE = "Deferred value timed out"

/** Promises waited on by index, each settled and marked within the timeout. */
export interface SettlingValues {
  /** By index: the promise the render and the payload see, settled and marked within the timeout. */
  promises: readonly Promise<unknown>[]
  /** Settles once every value settled, or once `stop` ran or the request aborted. */
  all(): Promise<void>
  /** The indexes whose value has not settled yet. */
  unsettled(): Set<number>
  /** Reads the indexes of `pending` in the order their values settle; `undefined` once all were read or the wait stopped. */
  settling(pending: readonly number[]): () => Promise<number | undefined>
  /** Clears the timers and ends every wait; a value settling after it is no longer masked or marked. */
  stop(): void
}

/** The deferred values of one page render, by id. */
export interface DeferredValues extends SettlingValues {
  /** The `deferred` sink of the page payload's `stringify`: each value's promise and its id. */
  ids: ReadonlyMap<Promise<unknown>, number>
  /** By id: the payload path a resolve script serializes the value from. */
  roots: readonly string[]
}

interface DeferOptions {
  /** `app.streamTimeout`: ms after which a value still pending is rejected with a 504. */
  timeout: number
  /** The rejection a value's own rejection becomes. */
  mask: (raw: unknown) => unknown
  signal: AbortSignal
}

/**
 * Replaces each promise among the values of a level in `reads` (the object of the level is copied, never changed) with one
 * that settles as it does, with the masked error when it rejects, or with a 504 after `timeout`, and is marked when it
 * settles. `undefined` when none holds a promise.
 */
export function deferValues(
  reads: Record<string, Record<string, unknown>>,
  options: DeferOptions,
  entries = deferredEntries(reads),
): DeferredValues | undefined {
  if (!entries.length) return undefined
  const values = settleWithin(
    entries.map(({ promise }) => promise),
    options,
  )
  const ids = new Map<Promise<unknown>, number>()
  const roots: string[] = []
  const copied = new Set<string>()
  entries.forEach(({ level, read }, id) => {
    const promise = values.promises[id]!
    if (isHeld(entries[id]!.promise)) markHeld(promise)
    ids.set(promise, id)
    if (!copied.has(level)) reads[level] = { ...reads[level] }
    copied.add(level)
    reads[level]![read] = promise
    roots.push(formatPath("payload.reads", [level, read]))
  })
  return { ...values, ids, roots }
}

/**
 * A promise per one of `raws` that settles as it does, with the masked error when it rejects, or with a 504 after
 * `timeout`, and is marked when it settles.
 */
export function settleWithin(
  raws: readonly Promise<unknown>[],
  { timeout, mask, signal }: DeferOptions,
): SettlingValues {
  const ready: number[] = []
  const cleanup: Array<() => void> = []
  let remaining = raws.length
  const done = Promise.withResolvers<void>()
  let changed = Promise.withResolvers<void>()
  let stopped = false

  function stop() {
    stopped = true
    signal.removeEventListener("abort", stop)
    for (const cancel of cleanup) cancel()
    cleanup.length = 0
    ready.length = 0
    done.resolve()
    changed.resolve()
  }

  const promises = raws.map((raw, id) => {
    const { promise, resolve, reject } = Promise.withResolvers<unknown>()
    promise.catch(() => {})
    const finish = (result: Settled) => {
      if (settledOf(promise)) return
      remaining--
      clearTimeout(timer)
      markSettled(promise, result)
      if (result.status === "fulfilled") resolve(result.value)
      else reject(result.reason)
      ready.push(id)
      changed.resolve()
      changed = Promise.withResolvers<void>()
      if (!remaining) done.resolve()
    }
    const timer = setTimeout(() => {
      // A timeout settles the client value. Keep reporting rejections until the request stops.
      finish({ status: "rejected", reason: createError({ status: 504, message: DEFERRED_TIMEOUT_MESSAGE }) })
    }, timeout)
    const detach = observe(raw, (result) =>
      finish(result.status === "fulfilled" ? result : { status: "rejected", reason: mask(result.reason) }),
    )
    cleanup.push(() => {
      clearTimeout(timer)
      detach()
    })
    return promise
  })
  if (!remaining) done.resolve()
  if (signal.aborted) stop()
  else signal.addEventListener("abort", stop, { once: true })

  return {
    promises,
    all: () => done.promise,
    unsettled: () => new Set(promises.flatMap((promise, id) => (settledOf(promise) ? [] : [id]))),
    settling(ids) {
      const wanted = new Set(ids)
      let cursor = 0
      return async () => {
        while (!stopped && wanted.size) {
          const id = ready[cursor]
          if (id === undefined) {
            if (!remaining) return
            await changed.promise
            continue
          }
          cursor++
          if (wanted.delete(id)) return id
        }
      }
    },
    stop,
  }
}

// A promise supplied by the app can outlive both its timeout and the request.
function observe(raw: Promise<unknown>, notify: ((result: Settled) => void) | undefined) {
  raw.then(
    (value) => notify?.({ status: "fulfilled", value }),
    (reason) => notify?.({ status: "rejected", reason }),
  )
  return () => {
    notify = undefined
  }
}
