import { holdAfterWork } from "../../server/after.ts"
import { currentRequestContext, type RequestStore } from "../../server/context.ts"
import { eventInternals, requestEvent, type HamurEvent, type RuntimeInfo } from "../../server/event.ts"
import { healthResponse, isDraining } from "../../server/health.ts"
import { startServerTiming } from "../../server/telemetry/server-timing.ts"
import { startTrace, type TraceState } from "../../server/telemetry/trace.ts"
import { linkRequest } from "../../server/telemetry/request-id.ts"
import { clientOf, linkTenant } from "../../server/tenant-source.ts"
import { DiagnosticError } from "../../shared/diagnostic-link.ts"
import { HAMUR_E2494 } from "../../shared/diagnostics/server/HAMUR_E2494.ts"
import { isFullRender, isMarkedNotFound, isPrerender, markFullRender } from "../../shared/prerender.ts"
import { isWarmup } from "../../shared/warmup.ts"
import { FALL_THROUGH } from "./errors.ts"
import { actionCallOf } from "./match.ts"
import type { PageRenderCall } from "./request-state.ts"
import type { RenderedPage, RenderPageOptions } from "./options.ts"
import { finishResponse } from "./answer-steps.ts"
import { startedServer, type HandlerParts, type Mode, type Server } from "./server.ts"
import { NO_RULE, createPass, type Pass, runPass, type AnswerState } from "./dispatch.ts"
import { afterSent, type Platform } from "./response.ts"
import { inPlugin, ready, setup } from "./setup.ts"

interface Call {
  request: Request
  url: URL
  platform: Platform
  mode: Mode
  pageRender: PageRenderCall | undefined
}

export interface Serving {
  /** With `fallthrough` the answer is `undefined` where nothing matched; the type stays `Response` so no other caller changes. */
  answer(request: Request, platform: Platform, local?: boolean): Promise<Response>
  /** The `pages()` stage alone for a `GET` of `request`, its HTML read whole and the payload object the render built. */
  renderPage(request: Request, options?: RenderPageOptions): Promise<RenderedPage>
}

const modeOf = (request: Request): Mode => (isPrerender(request) || isMarkedNotFound(request) ? "prerender" : "request")

const callOf = (request: Request, platform: Platform, mode: Mode, pageRender?: PageRenderCall): Call => ({
  request,
  url: new URL(request.url),
  platform,
  mode,
  pageRender,
})

export function createServing(parts: HandlerParts): Serving {
  const { setupContext } = parts
  let server: Server | undefined

  function serveProxy(request: Request, caller: HamurEvent, { env, ctx, caches, waitUntil }: Platform) {
    linkRequest(request, caller, "proxy")
    linkTenant(request, caller)
    return serve(callOf(request, { env, ctx, caches, waitUntil }, "request"))
  }

  async function serve(call: Call, local = false): Promise<Response> {
    // A worker can supply its first environment after the plugins have started.
    if (!server || !setupContext.originRead || setupContext.log.pending) {
      setup(setupContext, call.platform.env)
      const health = healthOf(parts, call)
      if (health) {
        void ready(setupContext).catch(() => {})
        return health
      }
      const metrics = scraped(parts, call)
      if (metrics) return metrics
      if (local && inPlugin(setupContext)) throw new DiagnosticError(HAMUR_E2494, {})
      // A startup failure still needs the request's rule headers and error hooks.
      await ready(setupContext).catch(() => {})
      server = startedServer(parts, await parts.buildId, serveProxy)
    }
    return healthOf(parts, call) ?? scraped(parts, call) ?? reported(server, call) ?? inContext(server, call)
  }

  return {
    answer: (request, platform, local) => serve(callOf(request, platform, modeOf(request)), local),
    renderPage: (request, options = {}) => renderedPage(serve, request, options),
  }
}

function healthOf({ healthPath, setupContext }: HandlerParts, { request, url, mode }: Call): Response | undefined {
  if (healthPath === undefined || mode !== "request" || url.pathname !== healthPath) return undefined
  return healthResponse(request.method, isDraining() ? "draining" : setupContext.pluginsDone ? "ok" : "starting")
}

const scraped = ({ setupContext: { metrics } }: HandlerParts, { request, mode }: Call): Response | undefined =>
  metrics?.matches(request.url) && mode !== "renderPage" ? metrics.scrape(request) : undefined

function reported(
  { setupContext: { reports }, startError, routing: { runsStage } }: Server,
  { request, platform, mode }: Call,
): Promise<Response> | undefined {
  return reports?.matches(request.url) && mode === "request" && !startError && runsStage("serverRoutes")
    ? reports.handle(request, platform.env)
    : undefined
}

function inContext(server: Server, call: Call): Promise<Response> {
  const { tracer, requestContext, noContext } = server.setupContext
  const { request, mode } = call
  const trace =
    tracer && mode !== "prerender" && !(server.setupContext.dev && isWarmup(request))
      ? startTrace(tracer, request)
      : undefined
  if (requestContext) {
    const store = (trace ? { trace } : {}) as RequestStore
    return requestContext.run(store, () => dispatch(server, call, trace, store))
  }
  const shared = currentRequestContext()
  return shared
    ? shared.run({ reason: noContext } as RequestStore, () => dispatch(server, call, trace, undefined))
    : dispatch(server, call, trace, undefined)
}

async function dispatch(
  server: Server,
  call: Call,
  trace: TraceState | undefined,
  store: RequestStore | undefined,
): Promise<Response> {
  const { setupContext } = server
  const { log, dev } = server.setupContext
  const { request, url, platform, mode, pageRender } = call
  const warmup = dev && isWarmup(request)
  const counted = warmup ? undefined : setupContext.metrics
  const start = log.requestLog || setupContext.serverTiming || setupContext.metrics ? performance.now() : 0
  counted?.begin()
  const state: AnswerState = {
    pageRender,
    matched: NO_RULE,
    platform,
    trace,
    warmup,
    counted,
    start,
  }
  const event = eventOf(server, call, state)
  if (store) store.event = event
  const pass = createPass(server, mode, request, url, event, state)
  let routed: Response
  try {
    routed = await runPass(pass)
  } catch (error) {
    if (!platform.fallthrough) throw error
    return passed(pass, error)
  }
  return finishResponse(pass, routed)
}

function eventOf(server: Server, { request, platform, mode, pageRender }: Call, state: AnswerState): HamurEvent {
  const { trace } = state
  const { setupContext, settings, matchContext, serverFunctionContext } = server
  const event = requestEvent(
    request,
    settings(),
    {
      runtime: platformRuntime(server, platform),
      upgrade: platform.upgrade,
      waitUntil: platform.waitUntil,
      address: platform.address,
      native: platform.native,
    },
    state,
  )
  if (pageRender) Object.assign(event.context, pageRender.context)
  const internals = eventInternals(event)
  internals.requestState = state
  internals.handedOver = false
  internals.stage = state
  if (trace) internals.trace = trace
  if (platform.disableTimeout) internals.disableTimeout = platform.disableTimeout
  if (platform.earlyHints) internals.earlyHints = platform.earlyHints
  if (setupContext.tenants) internals.tenantResolver = setupContext.tenants
  if (mode !== "prerender") internals.draftBuild = server.draftBuild
  internals.actionCall = () => actionCallOf(matchContext, request)
  internals.client = clientOf(request)
  internals.functionFailure = serverFunctionContext.failInProcess
  if (setupContext.serverTiming) startServerTiming(event)
  return event
}

/** The answer `undefined` of a request nothing matched under `fallthrough`; every other throw goes on. The request ends when the host has sent its own answer. */
function passed({ state, event, request }: Pass, error: unknown): Response {
  if (error !== FALL_THROUGH) throw error
  state.counted?.cancel()
  state.trace?.span?.end()
  eventInternals(event).handedOver = true
  if (holdAfterWork(event, false)) afterSent(event, request, undefined, state.platform)
  // The middleware host accepts a missing response. The published handler type is shared by all hosts.
  return undefined as unknown as Response
}

function platformRuntime({ setupContext: { runtime } }: Server, platform: Platform): RuntimeInfo {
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
  const ask: PageRenderCall = options.context ? { context: options.context } : {}
  const platform = options.address === undefined ? {} : { address: options.address }
  const response = await answer(callOf(asked, platform, "renderPage", ask))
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
