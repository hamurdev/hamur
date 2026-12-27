import { requestOf, type RequestInput } from "../../shared/request-input.ts"
import { watchHooks } from "../../hooks/index.ts"
import { holdAfterWork } from "../../server/after.ts"
import { currentRequestContext, type RequestStore } from "../../server/context.ts"
import { eventInternals, requestEvent, type HamurEvent, type RuntimeInfo } from "../../server/event.ts"
import { healthResponse, isDraining } from "../../server/health.ts"
import { startServerTiming } from "../../server/telemetry/server-timing.ts"
import { startTrace, type TraceState } from "../../server/telemetry/trace.ts"
import { clientOf } from "../../server/tenant-source.ts"
import { isFullRender, isMarkedNotFound, isPrerender, markFullRender } from "../../shared/prerender.ts"
import { isWarmup } from "../../shared/warmup.ts"
import { FALL_THROUGH } from "./errors.ts"
import { actionCallOf } from "./match.ts"
import type { PageAsk } from "./notes.ts"
import type { RenderedPage, RenderPageOptions } from "./options.ts"
import type { HandlerParts } from "./parts.ts"
import { finishResponse } from "./answer-steps.ts"
import { makeFacts, MODES, type Mode, type PlanFacts } from "./facts.ts"
import { NO_RULE, PlanContext, runPass, type AnswerState } from "./plan.ts"
import { afterSent, type Platform } from "./response.ts"
import { ready, setup } from "./setup.ts"

/** A request as it came, with the mode its plan is for. */
interface Call {
  request: RequestInput
  url: URL
  platform: Platform
  mode: Mode
  pageAsk: PageAsk | undefined
}

export interface Serving {
  /** With `fallthrough` the answer is `undefined` where nothing matched; the type stays `Response` so no other caller changes. */
  answer(request: RequestInput, platform: Platform): Promise<Response>
  /** The `pages()` stage alone for a `GET` of `request`, its HTML read whole and the payload object the render built. */
  renderPage(request: Request, options?: RenderPageOptions): Promise<RenderedPage>
  /** `undefined` until the start is done. */
  readonly facts: PlanFacts | undefined
}

/** A request the prerender marked runs its plans, and so does one marked for the 404 page alone. */
const modeOf = (request: RequestInput): Mode =>
  isPrerender(request) || isMarkedNotFound(request) ? MODES.prerender.first : MODES.request.first

const callOf = (request: RequestInput, platform: Platform, mode: Mode, pageAsk?: PageAsk): Call => ({
  request,
  url: new URL(request.url),
  platform,
  mode,
  pageAsk,
})

export function createServing(parts: HandlerParts): Serving {
  const { setupContext, hooks } = parts
  let facts: PlanFacts | undefined

  async function serve(call: Call): Promise<Response> {
    // A worker can supply its first environment after the plugins have started.
    if (!facts || !setupContext.originRead || setupContext.log.pending) {
      setup(setupContext, call.platform.env)
      const health = healthOf(parts, call)
      if (health) {
        void ready(setupContext).catch(() => {})
        return health
      }
      const metrics = scraped(parts, call)
      if (metrics) return metrics
      // A startup failure still needs the request's rule headers and error hooks.
      await ready(setupContext).catch(() => {})
      facts = makeFacts(parts, await parts.buildId)
    }
    return healthOf(parts, call) ?? scraped(parts, call) ?? reported(facts, call) ?? inContext(facts, call)
  }

  watchHooks(hooks, (name) => {
    if (facts && name === "request") facts = makeFacts(parts, facts.build)
  })
  return {
    answer: (request, platform) => serve(callOf(request, platform, modeOf(request))),
    renderPage: (request, options = {}) => renderedPage(serve, request, options),
    get facts() {
      return facts
    },
  }
}

function healthOf({ healthPath, setupContext }: HandlerParts, { request, url, mode }: Call): Response | undefined {
  if (healthPath === undefined || mode.from !== "request" || url.pathname !== healthPath) return undefined
  return healthResponse(request.method, isDraining() ? "draining" : setupContext.pluginsDone ? "ok" : "starting")
}

const scraped = ({ setupContext: { metrics } }: HandlerParts, { request, mode }: Call): Response | undefined =>
  metrics?.matches(request.url) && mode.from !== "renderPage" ? metrics.scrape(requestOf(request)) : undefined

function reported(
  { setupContext: { reports }, startError, runsStage }: PlanFacts,
  { request, platform, mode }: Call,
): Promise<Response> | undefined {
  return reports?.matches(request.url) && mode.from === "request" && !startError && runsStage("serverRoutes")
    ? reports.handle(requestOf(request), platform.env)
    : undefined
}

/** Runs the plan inside the request context; without one of its own, inside another handler's, which then says why there is none. */
function inContext(facts: PlanFacts, call: Call): Promise<Response> {
  const { tracer, requestContext, noContext } = facts.setupContext
  const { request, mode } = call
  const trace =
    tracer && mode.from !== "prerender" && !(facts.dev && isWarmup(requestOf(request)))
      ? startTrace(tracer, request)
      : undefined
  if (requestContext) {
    const store = (trace ? { trace } : {}) as RequestStore
    return requestContext.run(store, () => dispatch(facts, call, trace, store))
  }
  const shared = currentRequestContext()
  return shared
    ? shared.run({ reason: noContext } as RequestStore, () => dispatch(facts, call, trace, undefined))
    : dispatch(facts, call, trace, undefined)
}

async function dispatch(
  facts: PlanFacts,
  call: Call,
  trace: TraceState | undefined,
  store: RequestStore | undefined,
): Promise<Response> {
  const { setupContext, log, matchContext, dev } = facts
  const { request, url, platform, mode, pageAsk } = call
  const warmup = dev && isWarmup(requestOf(request))
  const counted = warmup ? undefined : setupContext.metrics
  const start = log.requestLog || setupContext.serverTiming || setupContext.metrics ? performance.now() : 0
  counted?.begin()
  const state: AnswerState = {
    pageAsk,
    matched: NO_RULE,
    platform,
    trace,
    warmup,
    counted,
    start,
  }
  const event = eventOf(facts, call, state)
  if (store) store.event = event
  const found = matchContext.find(url.pathname, request.method)
  const ctx = new PlanContext(facts, mode, request, url, event, state, found)
  let routed: Response
  try {
    routed = await runPass(ctx)
  } catch (error) {
    if (!platform.fallthrough) throw error
    return passed(ctx, error)
  }
  return finishResponse(ctx, routed)
}

function eventOf(facts: PlanFacts, { request, platform, mode, pageAsk }: Call, state: AnswerState): HamurEvent {
  const { trace } = state
  const { setupContext, settings, matchContext, serverFunctionContext } = facts
  const event = requestEvent(
    request,
    settings(),
    {
      runtime: platformRuntime(facts, platform),
      upgrade: platform.upgrade,
      waitUntil: platform.waitUntil,
      address: platform.address,
      native: platform.native,
    },
    state,
  )
  if (pageAsk) Object.assign(event.context, pageAsk.context)
  const internals = eventInternals(event)
  internals.notes = state
  internals.handedOver = false
  internals.stage = state
  if (trace) internals.trace = trace
  if (platform.disableTimeout) internals.disableTimeout = platform.disableTimeout
  if (platform.earlyHints) internals.earlyHints = platform.earlyHints
  if (setupContext.tenants) internals.tenantResolver = setupContext.tenants
  if (mode.from !== "prerender") internals.draftBuild = facts.draftBuild
  internals.actionCall = () => actionCallOf(matchContext, request)
  internals.client = clientOf(request)
  internals.functionFailure = serverFunctionContext.failInProcess
  if (setupContext.serverTiming) startServerTiming(event)
  return event
}

/** The answer `undefined` of a request nothing matched under `fallthrough`; every other throw goes on. The request ends when the host has sent its own answer. */
function passed({ state, event, input }: PlanContext, error: unknown): Response {
  if (error !== FALL_THROUGH) throw error
  state.counted?.cancel()
  state.trace?.span?.end()
  eventInternals(event).handedOver = true
  if (holdAfterWork(event, false)) afterSent(event, input, undefined, state.platform)
  // The middleware host accepts a missing response. The published handler type is shared by all hosts.
  return undefined as unknown as Response
}

function platformRuntime({ runtime }: PlanFacts, platform: Platform): RuntimeInfo {
  if (platform.env === undefined) return runtime
  return {
    ...runtime,
    env: platform.env as RuntimeInfo["env"],
    ...(platform.ctx ? { ctx: platform.ctx } : {}),
    ...(platform.caches ? { caches: platform.caches } : {}),
  }
}

async function renderedPage(
  answer: (call: Call) => Promise<Response>,
  request: Request,
  options: RenderPageOptions,
): Promise<RenderedPage> {
  const headers = new Headers(request.headers)
  headers.set("accept", "text/html")
  for (const name of ["if-none-match", "if-modified-since"]) headers.delete(name)
  const asked = new Request(request.url, { method: "GET", headers, signal: request.signal })
  if (isFullRender(request)) markFullRender(asked)
  const ask: PageAsk = options.context ? { context: options.context } : {}
  const platform = options.address === undefined ? {} : { address: options.address }
  const response = await answer(callOf(asked, platform, MODES.renderPage.first, ask))
  const location = response.headers.get("location")
  if (response.status >= 300 && response.status < 400 && location !== null) {
    await response.body?.cancel().catch(() => {})
    return { status: response.status, headers: response.headers, html: "", payload: undefined, redirect: location }
  }
  const html = await response.text()
  return {
    status: response.status,
    headers: response.headers,
    html,
    payload: ask.payload,
    ...(ask.error ? { error: ask.error.value } : {}),
  }
}
