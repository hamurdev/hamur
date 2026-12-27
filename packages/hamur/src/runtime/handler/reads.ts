import { runtimeConfigOf } from "../../app/app.ts"
import { watchSlowRead } from "../../app/dev-warn.ts"
import { createError, type HamurError } from "../../app/error.ts"
import { readPlace } from "../../app/read-place.ts"
import type { Reads } from "../../app/read.ts"
import { isRedirect, isRewrite, type HamurRedirect, type HamurRewrite } from "../../app/redirect.ts"
import {
  boundaryCatch,
  type RouteFailure,
  slotInput,
  type SlotPage,
  slotsWithReads,
  type LazyRoute,
  type LayoutMap,
} from "../../app/routes.ts"
import type { Logger } from "../../log/logger.ts"
import { markNoStore } from "../../server/cache.ts"
import { endRun, startRun, withinPageRead, type RequestStore } from "../../server/context.ts"
import { inputOf, eventInternals, type HamurEvent, eventStage } from "../../server/event.ts"
import { readKeys } from "../../server/memo.ts"
import { guardReadHeaders } from "../../server/read-headers.ts"
import { addServerTiming } from "../../server/telemetry/server-timing.ts"
import type { AsyncContext } from "../../server/telemetry/trace.ts"
import { deferredEntries, heldPromise } from "../../shared/deferred.ts"
import { DiagnosticError } from "../../shared/diagnostic-link.ts"
import { HAMUR_E3084 } from "../../shared/diagnostics/client/HAMUR_E3084.ts"
import { missingParam, bindReadInput, type ReadPlace, type ReadRecord } from "../../shared/page-reads.ts"
import { transport } from "../../shared/payload-types.ts"
import { isPrerender } from "../../shared/prerender.ts"
import { requestOf } from "../../shared/request-input.ts"
import { stringify } from "../../shared/serialize.ts"
import { slashPath } from "../../shared/slash-path.ts"
import { deferValues } from "../deferred.ts"
import type { HandlerValues } from "./options.ts"
import type { LoadedPage, StartedPage } from "./render.ts"
import { requestState } from "./request-state.ts"
import type { ShellContext } from "./shell.ts"
import { guardLazyRead, guardStatic } from "./static-window.ts"
import type { tracedRead } from "./tracing.ts"

/** What running a page's reads takes of the handler; it keeps the static reads already warned of. */
export interface ReadsContext {
  dev: boolean
  readonly requestContext: AsyncContext<RequestStore> | undefined
  log: { hamur: Pick<Logger, "warn"> }
  warnedStatic: Set<string>
  /** Dev only: told of each read that ended. */
  devReads: ((run: ReadRun) => void) | undefined
  /** What a function of `app/` a page reads gets beside its input. */
  configsOf(event: HamurEvent): HandlerValues["baseConfigs"]
  tracedRead: typeof tracedRead
}

/** A page or a layout whose reads the server runs. */
export interface ReadOwner {
  /** The key of its values in `payload.reads`. */
  name: string
  /** The page file from `app/` on, or the layout, for messages. */
  file: string
  reads: Readonly<Record<string, ReadRecord>>
  /** What each read calls, by its name. */
  calls: Readonly<Record<string, () => Promise<unknown>>>
  names: string[]
  /** The name of the layout, when it is one. */
  layout?: string
}

/** What the reads of one owner came to: its values by name, or the first of them that ends the page. */
export type ReadOutcome =
  | { name: string; type: "reads"; data: Record<string, unknown> }
  | { name: string; type: "error"; error: unknown }
  | { name: string; type: "redirect"; redirect: HamurRedirect }
  | { name: string; type: "rewrite"; rewrite: HamurRewrite }

/** Dev only: one read that ended in a server render. */
export interface ReadRun {
  /** The key of its values in `payload.reads`. */
  level: string
  name: string
  /** Its input at the URL, after the schemas of the page. */
  input?: unknown
  /** `"hit"`: an equal call of the same request had its value. */
  cache: "hit" | "miss"
  ms: number
}

/** The runs of one request by what a read calls and its input, so equal reads of a page, its layout and its slots are one. */
export type ReadRuns = Map<string, Promise<unknown>> | undefined

type InProcess = ((input: unknown, init: { event: HamurEvent } | ReturnType<typeof readContext>) => unknown) & {
  label?: string
}

function readContext({ configsOf }: ReadsContext, event: HamurEvent) {
  const app = requestState(event).app
  let runtimeConfig
  if (app) runtimeConfig = runtimeConfigOf(app)
  else {
    const config = configsOf(event).app
    runtimeConfig = { public: config.public, app: config.runtimeApp }
  }
  const input = inputOf(event)
  return {
    runtimeConfig,
    get signal() {
      return requestOf(input).signal
    },
  }
}

function pageFileOf(route: LazyRoute): string {
  if (route.file === undefined) return route.name
  const path = slashPath(route.file)
  return path.slice(path.lastIndexOf("/app/") + 1)
}

/** What each of `reads` calls: the handler the table gives, or a function of `app/` from `module`, which declares it. */
const callsOf = (
  reads: ReadOwner["reads"],
  handlers: ReadOwner["calls"] | undefined,
  module: () => Promise<unknown>,
): ReadOwner["calls"] => {
  const calls: Record<string, () => Promise<unknown>> = Object.create(null)
  for (const [name, { h }] of Object.entries(reads)) {
    const call = h === undefined ? async () => ((await module()) as { reads: Reads }).reads[name]!.fn : handlers?.[name]
    if (call) calls[name] = call
  }
  return calls
}

/** The chosen layout, then the pages above the first failure, outermost first. */
export function readOwners(
  chain: LazyRoute[],
  layout: string | undefined,
  layouts: LayoutMap,
  failedAt?: number,
): ReadOwner[] {
  const owners: ReadOwner[] = []
  function add(entry: LazyRoute | LayoutMap[string], name: string, component: () => Promise<unknown>, layout?: string) {
    if (!entry.reads) return
    const calls = callsOf(entry.reads, entry.readHandlers, component)
    const names = Object.keys(calls)
    if (names.length)
      owners.push({
        name,
        file: typeof entry === "function" ? "layout " + JSON.stringify(layout) : pageFileOf(entry),
        reads: entry.reads,
        calls,
        names,
        layout,
      })
  }
  if (layout !== undefined) {
    const load = layouts[layout]
    if (load) add(load, "layout:" + layout, load, layout)
  }
  for (const route of chain.slice(0, failedAt)) add(route, route.name, route.component)
  return owners
}

/** The owners with the reads `picks` names alone; one left with none gives an empty outcome. */
export const pickReads = (
  owners: ReadOwner[],
  picks: (owner: ReadOwner, name: string, record: ReadRecord) => boolean,
): ReadOwner[] =>
  owners.map((owner) => {
    const names = owner.names.filter((name) => picks(owner, name, owner.reads[name]!))
    return { ...owner, names, calls: Object.fromEntries(names.map((name) => [name, owner.calls[name]!])) }
  })

/** The names of the reads of `owners` a page waits for. */
const holdingNames = (owners: ReadOwner[]): string[] =>
  owners.flatMap(({ names, reads }) => names.filter((name) => !reads[name]!.lazy))

/** With `server.serverTiming`: how long one document waits for its reads, those of its slots too. */
function createReadClock() {
  let start: number | undefined
  let end = 0
  return {
    async wait<T>(owners: ReadOwner[], work: () => Promise<T>): Promise<T> {
      if (!holdingNames(owners).length) return work()
      start ??= performance.now()
      try {
        return await work()
      } finally {
        end = performance.now()
      }
    },
    /** The `read` entry, once each `wait` ended; none for a document that waited for no read. */
    add(event: HamurEvent, owners: ReadOwner[]): void {
      if (start !== undefined) addServerTiming(event, "read", end - start, holdingNames(owners).join(","))
    },
  }
}

/** Dev only: starts the clock of a read, and reports it once its run ended. */
function watchRead(report: (run: ReadRun) => void, level: string, name: string, input: unknown) {
  const start = performance.now()
  return (cache: ReadRun["cache"], run: Promise<unknown>): void => {
    const ended = () =>
      report({ level, name, ...(input === undefined ? {} : { input }), cache, ms: performance.now() - start })
    run.then(ended, ended)
  }
}

/**
 * Runs the reads of `owners` at once, each as a call of its handler in process on the request's event, so its middleware, its
 * `input` schema and its `authorize` run as in any other call, or of its function of `app/` with `readContext`. It waits for all but the lazy ones, whatever each answers.
 * What a read writes on the event goes through `guardReadHeaders`. `lost` is a URL no page matches.
 */
export async function readsOf(
  context: ReadsContext,
  event: HamurEvent,
  owners: ReadOwner[],
  place: ReadPlace & { path: string; lost?: boolean },
  runs: ReadRuns,
): Promise<ReadOutcome[]> {
  const internals = eventInternals(event)
  const run = (owner: ReadOwner, name: string, record: ReadRecord): Promise<unknown> => {
    const given = internals.givenRead?.(owner.name, name)
    if (given) return Promise.resolve(given.value)
    const missing = owner.layout === undefined ? undefined : missingParam(record.i, place.params)
    if (missing !== undefined)
      throw place.lost
        ? createError({ status: 404 })
        : new DiagnosticError(HAMUR_E3084, {
            layout: JSON.stringify(owner.layout),
            param: JSON.stringify(missing),
            path: place.path,
          })
    let owned = record.h !== undefined && !record.code && !transport.reducers.size
    const input = bindReadInput(record.i)(place, () => {
      owned = false
    })
    const called = stringify(input, "input")
    const key = `${record.h ?? `${owner.file}#${name}`}\0${called}`
    let pending = runs?.get(key)
    const watch = context.devReads && watchRead(context.devReads, owner.name, name, input)
    const memoized = () => record.h !== undefined && internals.memo?.get(record.h)?.has(called) === true
    const cache = watch && (pending || memoized()) ? "hit" : "miss"
    if (!pending) {
      const init = record.h === undefined ? readContext(context, event) : { event }
      pending = watchSlowRead(name, owner.name, place.path, () =>
        owner.calls[name]!().then((fn) => {
          if (owned) readKeys.set(init, { fn, input, key: called })
          const handler = fn as InProcess
          const call = () => handler(input, init)
          if (memoized()) return call()
          return context.tracedRead(event, { name, owner: owner.name, handler: handler.label }, call)
        }),
      )
      runs?.set(key, pending)
    }
    watch?.(cache, pending)
    return pending
  }
  const release = guardStatic(context, event, () => owners.map(({ file }) => file))
  guardReadHeaders(event)
  const reading = startRun(event, true)
  const eager: Promise<unknown>[] = []
  const lazy: Promise<unknown>[] = []
  let results: PromiseSettledResult<unknown>[]
  try {
    for (const owner of owners)
      for (const name of owner.names) {
        const record = owner.reads[name]!
        if (!record.lazy) eager.push(withinPageRead(reading, false, async () => run(owner, name, record)))
      }
    for (const owner of owners)
      for (const name of owner.names) {
        const record = owner.reads[name]!
        if (!record.lazy) continue
        const done = guardLazyRead(context, event, () => owner.file)
        const value = withinPageRead(reading, true, async () => run(owner, name, record))
        value.then(done, done)
        lazy.push(value)
      }
    const holding = Promise.allSettled(eager)
    if (lazy.length) void Promise.allSettled([...eager, ...lazy]).then(() => endRun(reading))
    else void holding.then(() => endRun(reading))
    results = await holding
  } finally {
    release()
  }
  let deferred = 0
  let next = 0
  const outcomes: ReadOutcome[] = []
  for (const owner of owners) {
    const { name } = owner
    const data: Record<string, unknown> = {}
    let outcome: ReadOutcome | undefined
    for (const key of owner.names) {
      if (owner.reads[key]!.lazy) {
        const promise = lazy[deferred++]!
        if (!outcome) data[key] = promise
        continue
      }
      const result = results[next++]!
      if (outcome) continue
      const value = result.status === "rejected" ? result.reason : result.value
      if (isRedirect(value)) outcome = { name, type: "redirect", redirect: value }
      else if (isRewrite(value)) outcome = { name, type: "rewrite", rewrite: value }
      else if (result.status === "rejected") outcome = { name, type: "error", error: value }
      else data[key] = value
    }
    outcomes.push(outcome ?? { name, type: "reads", data })
  }
  return outcomes
}

async function startReads(pageContext: PageReadServices, event: HamurEvent, page: LoadedPage, started: StartedPage) {
  const { url, lost, match, full, serverRendered, caught, route, building } = page
  const { layout } = started
  const { chain } = match
  const { readsOf, layouts, serverTiming } = pageContext
  eventStage(event).phase = "read"
  const loadedAt = Date.now()
  const loading = serverRendered || full
  let heldReads: Map<string, Record<string, unknown>> | undefined
  // A shell's lazy reads are each request's own: at the build none runs, so nothing one writes is in the shell.
  const readsNow = (all: ReadOwner[]): ReadOwner[] => {
    if (!building || building.settlesReads) return all
    const holding = pickReads(all, (_owner, _name, { lazy }) => !lazy)
    all.forEach(({ name, calls }, index) => {
      const held = Object.keys(calls).filter((read) => !Object.hasOwn(holding[index]?.calls ?? {}, read))
      if (held.length)
        (heldReads ??= new Map()).set(name, Object.fromEntries(held.map((read) => [read, heldPromise()])))
    })
    return holding
  }
  const readClock = serverTiming ? createReadClock() : undefined
  const waitFor: typeof readsOf = readClock
    ? (event, owners, ...rest) => readClock.wait(owners, () => readsOf(event, owners, ...rest))
    : readsOf
  const owners = loading ? readsNow(readOwners(chain, layout, layouts, caught?.failure?.index)) : []
  const runs: ReadRuns = new Map()
  const reading = owners.length
    ? waitFor(event, owners, { ...readPlace(match, route), path: route.path, lost: lost !== undefined }, runs)
    : undefined
  const slotPages =
    loading && match.slots
      ? slotsWithReads(match, caught?.failure?.index).map((slot) => ({
          slot,
          slotOwners: readsNow(readOwners(slot.match.chain, undefined, layouts)),
        }))
      : []

  const eachSlot = slotPages.map(async ({ slot, slotOwners }) => {
    const input = await slotInput(url, slot.match)
    const outcomes = slotOwners.length
      ? await waitFor(event, slotOwners, { ...readPlace(slot.match, input), path: route.path }, runs)
      : []
    return { slot, outcomes }
  })
  const slots = Promise.all(eachSlot)
  // The page can redirect before consuming a rejected slot.
  void slots.catch(() => {})
  const ran = await (reading ?? [])
  const slotsEnded = await Promise.allSettled(eachSlot)
  if (readClock) {
    const ended = slotsEnded.flatMap((slot) => (slot.status === "fulfilled" ? slot.value.outcomes : []))
    // The page a rewrite leads to is rendered on the same event, and its reads are those of the document.
    if (![...ran, ...ended].some(({ type }) => type === "rewrite"))
      readClock.add(event, [...owners, ...slotPages.flatMap((page) => page.slotOwners)])
  }
  return { ran, slots, heldReads, loadedAt }
}

export type PageReads = Exclude<Awaited<ReturnType<typeof readPage>>, Response>

export async function readPage(
  pageContext: PageReadServices,
  event: HamurEvent,
  page: LoadedPage,
  started: StartedPage,
) {
  const { url, match, serverRendered, caught } = page
  const { chain } = match
  const { ran, slots, heldReads, loadedAt } = await startReads(pageContext, event, page, started)
  const readData: Record<string, Record<string, unknown>> = {}
  const { normalizeError, redirectResponse, answerable, streamTimeout, maskRendered } = pageContext
  const keep = ({ name, data: values }: Extract<ReadOutcome, { type: "reads" }>) => {
    readData[name] = { ...values, ...heldReads?.get(name) }
  }
  for (const outcome of ran) {
    if (outcome.type === "redirect")
      return redirectResponse(answerable(outcome.redirect, event, url), event.response.headers)
    if (outcome.type === "rewrite") throw outcome.rewrite
    if (outcome.type === "error") {
      if (
        caught?.take(
          chain.findIndex((entry) => entry.name === outcome.name),
          outcome.error,
        )
      )
        break
      throw outcome.error
    }
    keep(outcome)
  }
  const failedSlots: Array<{ slot: SlotPage; failure: RouteFailure }> = []
  for (const { slot, outcomes: slotOutcomes } of await slots) {
    if (caught?.failure && slot.owner >= caught.failure.index) continue
    const slotCaught = boundaryCatch(slot.match.chain, normalizeError)
    for (const outcome of slotOutcomes) {
      if (outcome.type === "redirect")
        return redirectResponse(answerable(outcome.redirect, event, url), event.response.headers)
      if (outcome.type === "rewrite") throw outcome.rewrite
      if (outcome.type === "error") {
        const index = slot.match.chain.findIndex((entry) => entry.name === outcome.name)
        // A file or a cached answer would keep the failure until the next build or fill.
        if (!serverRendered || isPrerender(inputOf(event)) || !slotCaught.take(index, outcome.error))
          throw outcome.error
        markNoStore(event)
        failedSlots.push({ slot, failure: { index, error: outcome.error } })
        break
      }
      keep(outcome)
    }
  }
  const readEntries = deferredEntries(readData)
  const runningReads = readEntries.length ? new Set(readEntries.map(({ promise }) => promise)) : undefined
  if (runningReads) {
    for (const promise of runningReads) {
      const done = () => void runningReads.delete(promise)
      promise.then(done, done)
    }
  }
  const deferred = readEntries.length
    ? deferValues(
        readData,
        { timeout: streamTimeout, mask: maskRendered(event), signal: inputOf(event).signal },
        readEntries,
      )
    : undefined
  return { loadedAt, readData, failedSlots, deferred, runningReads, readEntries }
}

export interface PageReadServices {
  readsOf: ShellContext["readsOf"]
  layouts: LayoutMap
  readonly serverTiming: boolean
  normalizeError: (raw: unknown) => HamurError
  redirectResponse: (redirect: { to: string; status: number }, headers: Headers) => Response
  answerable: (redirect: HamurRedirect, event: HamurEvent, url: URL) => HamurRedirect
  streamTimeout: number
  maskRendered: ShellContext["maskRendered"]
}
