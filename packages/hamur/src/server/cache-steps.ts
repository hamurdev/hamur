import { diagnostic, DiagnosticError } from "../shared/diagnostic-link.ts"
import { HAMUR_E2496, HAMUR_W2497, HAMUR_W2498 } from "../shared/diagnostics/texts/server.ts"
import { requestStore } from "./context.ts"
import { useLogger, type HamurEvent } from "./event.ts"
import { perOwner } from "./in-flight.ts"
import { memoryMount, useStorage, type Storage } from "./storage/index.ts"
import { callerChain } from "./telemetry/request-id.ts"

/** ms a cached answer waits for one read, write or counter step of a storage. */
const STEP_TIMEOUT = 3_000
/** Timeouts in a row that pause a storage. */
const MAX_TIMEOUTS = 3
/** ms between two tries of a paused storage. */
const PAUSE = 10_000
/** ms between two log lines of a pause that goes on. */
const REPORT_INTERVAL = 60_000

/** What a step gives when its storage is skipped or did not answer in time. It is logged where it is found, so its callers report nothing. */
export const SILENT = Symbol("silent storage")

interface Pause {
  since: number
  /** When the next read may try the storage. */
  next: number
  skipped: number
  lastSkip: number
  reported: number
}

/** The timeouts in a row of each storage that has one, for the whole process; it holds no promise, so requests on Workers can share it. */
const rows = new WeakMap<Storage, { timeouts: number; pause?: Pause }>()

/** The storages each request no longer waits for, by its outermost event; a lookup outside a request is its own. */
let silent: WeakMap<object, Set<Storage>> | undefined

/** A call that is waited for. */
interface Step {
  base: string
  storage: Storage
  asker: { event: HamurEvent | undefined; fail(error: unknown): void }
  /** Set for the read that tries a paused storage. */
  trial?: Pause
  /** When its time is over, by `performance.now()`. */
  due: number
  reject(reason: unknown): void
  ended: boolean
  previous?: Step
  next?: Step
}

/**
 * The steps waited for now, oldest first. All have the same time, so one timer does for any number of them. They are a linked list
 * because each hit adds and removes some, which costs a `Set` several times as much.
 */
interface Waiting {
  first?: Step
  last?: Step
  timer?: ReturnType<typeof setTimeout>
}

const waitingOf = perOwner((): Waiting => ({}))

/** One for a request with its cache forks and in-process calls. */
const requestOf = (asker: Step["asker"]): object => (asker.event && callerChain(asker.event).at(-1)) ?? asker

const log = () => useLogger().child({ name: "hamur" })

function noteTimeout(base: string, storage: Storage, fail: (error: unknown) => void): void {
  let row = rows.get(storage)
  if (!row) rows.set(storage, (row = { timeouts: 0 }))
  if (row.pause) return
  const name = JSON.stringify(base)
  if (++row.timeouts === 1) fail(new DiagnosticError(HAMUR_E2496, { name }))
  if (row.timeouts < MAX_TIMEOUTS) return
  const now = Date.now()
  row.pause = { since: now, next: now + PAUSE, skipped: 0, lastSkip: now, reported: now }
  log().warn(diagnostic(HAMUR_W2497, { name }))
}

function noteAnswer(storage: Storage): void {
  if (rows.get(storage)?.pause === undefined) rows.delete(storage)
}

function noteSkip(base: string, pause: Pause): void {
  const now = Date.now()
  if (now - pause.lastSkip >= REPORT_INTERVAL) pause.skipped = 0
  pause.lastSkip = now
  pause.skipped++
  if (now - pause.reported < REPORT_INTERVAL) return
  log().warn(diagnostic(HAMUR_W2498, { name: JSON.stringify(base), count: pause.skipped }))
  pause.reported = now
  pause.skipped = 0
}

function arm(waiting: Waiting, ms: number): void {
  waiting.timer = setTimeout(() => {
    const now = performance.now()
    const due: Step[] = []
    let next = waiting.first
    for (; next && next.due <= now; next = next.next) due.push(next)
    // an answer that came while the process was busy is read in the turn after the timer's own
    if (due.length) setTimeout(() => endLate(waiting, due), 0)
    if (next) arm(waiting, Math.ceil(next.due - now))
    else waiting.timer = undefined
  }, ms)
}

/** False for a step that had ended before. */
function end(waiting: Waiting, step: Step): boolean {
  if (step.ended) return false
  step.ended = true
  if (step.previous) step.previous.next = step.next
  else waiting.first = step.next
  if (step.next) step.next.previous = step.previous
  else waiting.last = step.previous
  // a call the storage never answers keeps its own step, not those that came after it
  step.previous = step.next = undefined
  if (!waiting.first) {
    clearTimeout(waiting.timer)
    waiting.timer = undefined
  }
  return true
}

/** Ends the steps of `due` that still wait and, with them, all others of the same request on the same storage. */
function endLate(waiting: Waiting, due: Step[]): void {
  silent ??= new WeakMap()
  for (const step of due) {
    if (step.ended) continue
    const request = requestOf(step.asker)
    let storages = silent.get(request)
    if (!storages) silent.set(request, (storages = new Set()))
    if (storages.has(step.storage)) continue
    storages.add(step.storage)
    if (step.trial) step.trial.next = Date.now() + PAUSE
    else noteTimeout(step.base, step.storage, step.asker.fail)
  }
  let next: Step | undefined
  for (let step = waiting.first; step; step = next) {
    next = step.next
    if (silent.get(requestOf(step.asker))?.has(step.storage) && end(waiting, step)) step.reject(SILENT)
  }
}

/** `work`, or `SILENT` as its rejection once its time is over; what `work` gives after that is dropped. */
function inTime<T>(base: string, storage: Storage, asker: Step["asker"], work: Promise<T>, trial?: Pause): Promise<T> {
  const waiting = waitingOf() ?? {}
  return new Promise<T>((resolve, reject) => {
    const previous = waiting.last
    const due = performance.now() + STEP_TIMEOUT
    const step: Step = { base, storage, asker, trial, due, reject, ended: false, previous, next: undefined }
    if (previous) previous.next = step
    else waiting.first = step
    waiting.last = step
    if (!waiting.timer) arm(waiting, STEP_TIMEOUT)
    work.then(
      (value) => {
        if (!end(waiting, step)) return
        if (!trial) noteAnswer(storage)
        resolve(value)
      },
      (error: unknown) => {
        if (end(waiting, step)) reject(error)
      },
    )
  })
}

/** Reads a paused storage once, for no one who waits. The next try is set first, so a request that ends on Workers cannot leave the pause without one. */
async function tryAgain(base: string, storage: Storage, pause: Pause, read: () => Promise<unknown>): Promise<void> {
  pause.next = Date.now() + STEP_TIMEOUT + PAUSE
  try {
    await inTime(base, storage, { event: undefined, fail: () => {} }, read(), pause)
  } catch (error) {
    if (error === SILENT) return
  }
  if (rows.get(storage)?.pause !== pause) return
  rows.delete(storage)
  log().info(`storage ${JSON.stringify(base)} answers again after ${Math.round((Date.now() - pause.since) / 1000)} s`)
}

/** The storage calls a lookup and its fill wait for. */
export interface StorageSteps {
  /** `step` on the mount `base`; rejects with `SILENT`, and calls nothing, while the storage is skipped. A `read` may try a paused storage in the background. */
  run<T>(base: string, step: (storage: Storage) => Promise<T>, read?: "read"): Promise<T>
  /** The rest of the request skips the mount `base`. */
  leave(base: string): void
}

/** The steps of one lookup, made for `event` or the request running now; `fail` gets the first timeout of a row. A `memory` mount is called as it is. */
export function storageSteps(
  event: HamurEvent | undefined,
  waitUntil: (promise: Promise<unknown>) => void,
  fail: (error: unknown) => void,
): StorageSteps {
  const asker = { event: requestStore()?.event ?? event, fail }
  let skipped: Set<Storage> | undefined

  function skip(base: string, storage: Storage, pause: Pause): void {
    if (skipped?.has(storage)) return
    ;(skipped ??= new Set()).add(storage)
    noteSkip(base, pause)
  }

  return {
    run(base, step, read) {
      let storage: Storage
      try {
        storage = useStorage(base)
      } catch (error) {
        // a mount that cannot open is a failed step, which the callers catch on the promise
        return Promise.reject(error)
      }
      if (memoryMount(base)) return step(storage)
      const pause = rows.get(storage)?.pause
      if (pause) {
        if (read && Date.now() >= pause.next) waitUntil(tryAgain(base, storage, pause, () => step(storage)))
        skip(base, storage, pause)
        return Promise.reject(SILENT)
      }
      if (silent?.get(requestOf(asker))?.has(storage)) return Promise.reject(SILENT)
      return inTime(base, storage, asker, step(storage))
    },
    leave(base) {
      const request = requestOf(asker)
      silent ??= new WeakMap()
      const storages = silent.get(request)
      if (storages) storages.add(useStorage(base))
      else silent.set(request, new Set([useStorage(base)]))
    },
  }
}
