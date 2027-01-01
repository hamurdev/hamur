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
/** ms from a failed try of a paused storage to the next, and how long a request skips a storage it waited for in vain. */
const PAUSE = 10_000
/** ms between two log lines of a pause that goes on. */
const REPORT_INTERVAL = 60_000

/** What a step gives when its storage is skipped or did not answer in time. Its callers report what `StorageSteps.first` gives for it, if anything. */
export const SILENT = Symbol("silent storage")

/** The key a trial asks a paused storage for. It is no entry, so nothing stored can make the trial fail. */
const TRIAL_KEY = "trial"

interface Pause {
  since: number
  /** When the next step may try the storage. */
  next: number
  skipped: number
  lastSkip: number
  reported: number
  /** Whether a trial's error is in the log. */
  failed?: true
}

interface Health {
  /** How many steps got a value in time. */
  answers: number
  /** Timeouts in a row of steps during which the storage gave no value. */
  timeouts: number
  /** `answers` at the last timeout that was logged. */
  reported?: number
  pause?: Pause
}

/** What the process knows of each storage; it holds no promise, so requests on Workers can share it. */
const healths = new WeakMap<Storage, Health>()

/** Until when (`Date.now()`) each request skips the storages it waited for in vain, by its outermost event; a lookup outside a request is its own. */
let silent: WeakMap<object, Map<Storage, number>> | undefined

interface Asker {
  event: HamurEvent | undefined
  /** The timeouts to report, which the asker does itself: the timer that finds them runs in the context of any request. */
  firsts: DiagnosticError[]
}

/** A call that is waited for. */
interface Step {
  base: string
  storage: Storage
  health: Health
  /** `health.answers` when it began. */
  answers: number
  /** Unset once it has ended, as are the two callbacks: a call the storage never ends keeps its step. */
  asker?: Asker
  /** When its time is over, by `performance.now()`. */
  due: number
  resolve?(value: unknown): void
  reject?(reason: unknown): void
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
const requestOf = (asker: Asker): object => (asker.event && callerChain(asker.event).at(-1)) ?? asker

const log = () => useLogger().child({ name: "hamur" })

function healthOf(storage: Storage): Health {
  let health = healths.get(storage)
  if (!health) healths.set(storage, (health = { answers: 0, timeouts: 0 }))
  return health
}

function noteTimeout({ base, health, answers }: Step, asker: Asker): void {
  if (health.pause) return
  const name = JSON.stringify(base)
  if (health.reported !== health.answers) {
    health.reported = health.answers
    asker.firsts.push(new DiagnosticError(HAMUR_E2496, { name }))
  }
  // a storage that gave another step a value meanwhile is slow for this one, not silent
  if (answers !== health.answers || ++health.timeouts < MAX_TIMEOUTS) return
  const now = Date.now()
  health.pause = { since: now, next: now + PAUSE, skipped: 0, lastSkip: now, reported: now }
  log().warn(diagnostic(HAMUR_W2497, { name }))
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
  if (!step.reject) return false
  step.asker = step.resolve = step.reject = undefined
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

function skips(asker: Asker, storage: Storage): boolean {
  const until = silent?.get(requestOf(asker))?.get(storage)
  return until !== undefined && Date.now() < until
}

/** Ends the steps of `due` that still wait and, with them, all others of the same request on the same storage. */
function endLate(waiting: Waiting, due: Step[]): void {
  silent ??= new WeakMap()
  for (const step of due) {
    if (!step.asker || skips(step.asker, step.storage)) continue
    const request = requestOf(step.asker)
    let storages = silent.get(request)
    if (!storages) silent.set(request, (storages = new Map()))
    storages.set(step.storage, Date.now() + PAUSE)
    noteTimeout(step, step.asker)
  }
  let next: Step | undefined
  for (let step = waiting.first; step; step = next) {
    next = step.next
    const { asker, reject } = step
    if (asker && skips(asker, step.storage) && end(waiting, step)) reject!(SILENT)
  }
}

/** `work`, or `SILENT` as its rejection once its time is over; what `work` gives after that is dropped. */
function inTime<T>(base: string, storage: Storage, health: Health, asker: Asker, work: Promise<T>): Promise<T> {
  const waiting = waitingOf() ?? {}
  const due = performance.now() + STEP_TIMEOUT
  const step: Step = { base, storage, health, answers: health.answers, asker, due, previous: waiting.last }
  const result = new Promise<T>((resolve, reject) => {
    step.resolve = resolve as (value: unknown) => void
    step.reject = reject
  })
  if (step.previous) step.previous.next = step
  else waiting.first = step
  waiting.last = step
  if (!waiting.timer) arm(waiting, STEP_TIMEOUT)
  follow(work, waiting, step)
  return result
}

/** Apart from `inTime`, so that a call the storage never ends holds no more than its step. */
function follow(work: Promise<unknown>, waiting: Waiting, step: Step): void {
  work.then(
    (value) => {
      const { resolve, health } = step
      if (!end(waiting, step)) return
      health.answers++
      health.timeouts = 0
      resolve!(value)
    },
    (error: unknown) => {
      const { reject } = step
      if (end(waiting, step)) reject!(error)
    },
  )
}

/**
 * Asks a paused storage once, for no one who waits. Only a value in time ends the pause. The next try is set first, so a request
 * that ends on Workers cannot leave the pause without one.
 */
async function tryAgain(
  base: string,
  storage: Storage,
  health: Health,
  pause: Pause,
  fail: (error: unknown) => void,
): Promise<void> {
  pause.next = Date.now() + STEP_TIMEOUT + PAUSE
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<typeof SILENT>((resolve) => {
    timer = setTimeout(() => resolve(SILENT), STEP_TIMEOUT)
    // no one waits for it, so it must not keep the process
    ;(timer as { unref?: () => void }).unref?.()
  })
  try {
    if ((await Promise.race([storage.hasItem(TRIAL_KEY), late])) === SILENT) return
  } catch (error) {
    pause.next = Date.now() + PAUSE
    if (pause.failed) return
    pause.failed = true
    return fail(error)
  } finally {
    clearTimeout(timer)
  }
  if (health.pause !== pause) return
  health.pause = undefined
  health.timeouts = 0
  health.answers++
  log().info(`storage ${JSON.stringify(base)} answers again after ${Math.round((Date.now() - pause.since) / 1000)} s`)
}

/** The storage calls a lookup and its fill wait for. */
export interface StorageSteps {
  /** `step` on the mount `base`; rejects with `SILENT`, and calls nothing, while the storage is skipped. */
  run<T>(base: string, step: (storage: Storage) => Promise<T>): Promise<T>
  /** The timeout to report for a `SILENT`, given once: that of a storage that did not answer since its last value. */
  first(): DiagnosticError | undefined
}

/** The steps of one lookup, made for `event` or the request running now; `fail` gets the error of a trial. A `memory` mount is called as it is. */
export function storageSteps(
  event: HamurEvent | undefined,
  waitUntil: (promise: Promise<unknown>) => void,
  fail: (error: unknown) => void,
): StorageSteps {
  const asker: Asker = { event: requestStore()?.event ?? event, firsts: [] }
  let skipped: Set<Storage> | undefined

  function skip(base: string, storage: Storage, pause: Pause): void {
    if (skipped?.has(storage)) return
    ;(skipped ??= new Set()).add(storage)
    noteSkip(base, pause)
  }

  return {
    run(base, step) {
      let storage: Storage
      try {
        storage = useStorage(base)
      } catch (error) {
        // a mount that cannot open is a failed step, which the callers catch on the promise
        return Promise.reject(error)
      }
      if (memoryMount(base)) return step(storage)
      const health = healthOf(storage)
      const { pause } = health
      if (pause) {
        if (Date.now() >= pause.next) waitUntil(tryAgain(base, storage, health, pause, fail))
        skip(base, storage, pause)
        return Promise.reject(SILENT)
      }
      if (silent && skips(asker, storage)) return Promise.reject(SILENT)
      return inTime(base, storage, health, asker, step(storage))
    },
    first: () => asker.firsts.shift(),
  }
}
