import { diagnostic, DiagnosticError } from "../shared/diagnostic-link.ts"
import { HAMUR_E2496, HAMUR_W2497, HAMUR_W2498 } from "../shared/diagnostics/texts/server.ts"
import { requestStore } from "./context.ts"
import { useLogger, type HamurEvent } from "./event.ts"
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

/** What one request knows of its storages: those it no longer waits for, and the steps it waits for now. */
interface Waits {
  silent: Set<Storage>
  open: Set<{ storage: Storage; giveUp(): void }>
}

const requests = new WeakMap<HamurEvent, Waits>()

/** One `Waits` for a request with its cache forks and in-process calls; outside a request each lookup has its own. */
function waitsOf(event: HamurEvent | undefined): Waits {
  const current = requestStore()?.event ?? event
  const request = current && callerChain(current).at(-1)
  let waits = request && requests.get(request)
  if (!waits) {
    waits = { silent: new Set(), open: new Set() }
    if (request) requests.set(request, waits)
  }
  return waits
}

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

/** `work`, or `SILENT` as its rejection once `late` ran or `giveUp` was called; what `work` gives after that is dropped. */
function withDeadline<T>(work: Promise<T>, late: () => void, ended: (answered: boolean) => void) {
  const { promise, resolve, reject } = Promise.withResolvers<T>()
  let open = true
  const end = (answered: boolean): boolean => {
    if (!open) return false
    open = false
    clearTimeout(timer)
    ended(answered)
    return true
  }
  const giveUp = () => {
    if (end(false)) reject(SILENT)
  }
  // an answer that came while the process was busy is read in the turn after the timer's own
  let timer = setTimeout(() => {
    timer = setTimeout(() => {
      late()
      giveUp()
    }, 0)
  }, STEP_TIMEOUT)
  work.then(
    (value) => {
      if (end(true)) resolve(value)
    },
    (error: unknown) => {
      if (end(false)) reject(error)
    },
  )
  return { promise, giveUp }
}

/** Reads a paused storage once, for no one who waits. The next try is set first, so a request that ends on Workers cannot leave the pause without one. */
async function tryAgain(base: string, storage: Storage, pause: Pause, read: () => Promise<unknown>): Promise<void> {
  pause.next = Date.now() + STEP_TIMEOUT + PAUSE
  try {
    await withDeadline(
      read(),
      () => void (pause.next = Date.now() + PAUSE),
      () => {},
    ).promise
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
  let waits: Waits | undefined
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
      const { silent, open } = (waits ??= waitsOf(event))
      if (silent.has(storage)) return Promise.reject(SILENT)
      const late = () => {
        if (silent.has(storage)) return
        silent.add(storage)
        noteTimeout(base, storage, fail)
        for (const other of open) if (other.storage === storage && other !== wait) other.giveUp()
      }
      const { promise, giveUp } = withDeadline(step(storage), late, (answered) => {
        open.delete(wait)
        if (answered) noteAnswer(storage)
      })
      const wait = { storage, giveUp }
      open.add(wait)
      return promise
    },
    leave(base) {
      ;(waits ??= waitsOf(event)).silent.add(useStorage(base))
    },
  }
}
