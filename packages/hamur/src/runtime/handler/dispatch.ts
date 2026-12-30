import { createError } from "../../app/error.ts"
import {
  MAX_REWRITES,
  rewriteLoopError,
  rewriteAppPath,
  isRedirect,
  isRewrite,
  type HamurRewrite,
} from "../../app/redirect.ts"
import type { RouteRule } from "../../config/types.ts"
import { bindSteps, type StageName } from "../../pipeline/stages.ts"
import { alreadyRead } from "../../server/body.ts"
import { notePlatformKept } from "../../server/cache.ts"
import { answerCors } from "../../server/cors.ts"
import { armDeadline, discard, withinDeadline } from "../../server/deadline.ts"
import { readDraftMode } from "../../server/draft.ts"
import { eventInternals, eventStage, type AnswerMarks, type EventStage, type HamurEvent } from "../../server/event.ts"
import { acceptsHtml, toResponse } from "../../server/handler.ts"
import { SAFE_METHODS } from "../../server/origin.ts"
import type { ServerMetrics } from "../../server/telemetry/metrics.ts"
import { keepCaller } from "../../server/telemetry/request-id.ts"
import { inSpan, type TraceState } from "../../server/telemetry/trace.ts"
import { resolveRequestTenant } from "../../server/tenant-source.ts"
import { ownRequestURL } from "../../server/utils.ts"
import { upgradeSocket } from "../../server/websocket.ts"
import { corsPlan } from "../../shared/cors-plan.ts"
import { DiagnosticError } from "../../shared/diagnostic-link.ts"
import { HAMUR_E2109 } from "../../shared/diagnostics/server/HAMUR_E2109.ts"
import { HAMUR_E2110 } from "../../shared/diagnostics/server/HAMUR_E2110.ts"
import { HAMUR_E2111 } from "../../shared/diagnostics/server/HAMUR_E2111.ts"
import { HAMUR_E2170 } from "../../shared/diagnostics/server/HAMUR_E2170.ts"
import { MANIFEST_FILE, manifestBody, MANIFEST_TYPE } from "../../shared/manifest.ts"
import {
  carryMarks,
  isPrerender,
  isMarkedNotFound,
  markedErrorPage,
  markedRedirectPage,
  entriesAsk,
} from "../../shared/prerender.ts"
import { redirectKey } from "../../shared/redirects.ts"
import { rerouteInput } from "../../shared/reroute.ts"
import { requestMatcher } from "../../shared/route-match.ts"
import {
  cachesAnswers,
  rewriteQuery,
  ruleRedirect,
  ruleRewrite,
  type RouteRuleMatch,
} from "../../shared/route-rules.ts"
import { locationHeaders, redirectTarget, stripBase, rewriteTarget } from "../../shared/url.ts"
import { ruleRequest } from "../rule-request.ts"
import { serverComponentNameOf } from "../server-components.ts"
import { serverIslandNameOf } from "../server-islands.ts"
import { runRequestList } from "../server-root.ts"
import { accessStep } from "./access.ts"
import { responseHooks } from "./document.ts"
import { entriesAnswer } from "./entries.ts"
import { errorResponse } from "./error-page.ts"
import { FALL_THROUGH, rendered, failed } from "./errors.ts"
import type { Mode, Server } from "./server.ts"
import type { Found } from "./find.ts"
import { actionCallOf, functionIdOf, pageMayAnswer } from "./match.ts"
import { ruleProxy, fallbackProxy } from "./proxy.ts"
import type { RequestState } from "./request-state.ts"
import { withAddedHeaders, type Platform } from "./response.ts"
import { serverComponentRoute, serverIslandRoute } from "./server-component.ts"
import { serverFunction } from "./server-function.ts"
import { lookUpFile } from "./static.ts"
import {
  envTarget,
  originStep,
  revalidated,
  forwards,
  pageAnswer,
  runHandlerRoute,
  runServerMiddleware,
  maintenanceStep,
  limitRate,
} from "./steps.ts"
import { sampledTrace } from "./tracing.ts"

interface Rewrite {
  visited: [string, ...string[]]
  enteredMiddleware: Set<object>
  /** A deadline on an enclosing pass also closes its target. */
  waitingPass: Pass | undefined
}

/** What the answer of a request is made with beside its event; `matched` is the request's own rule, not a rewrite target's, `NO_RULE` until rule matching. */
export interface AnswerState extends RequestState, AnswerMarks, EventStage {
  matched: RouteRuleMatch
  platform: Platform
  trace: TraceState | undefined
  warmup: boolean
  counted: ServerMetrics | undefined
  start: number
  /** No cache outside the app may keep the answer, and its headers say so. */
  keptByNone?: boolean
}

type Next = () => Promise<Response>
export interface Pass {
  context: Server
  mode: Mode
  request: Request
  url: URL
  event: HamurEvent
  state: AnswerState
  found: Found
  rewrite?: Rewrite
  devEndpoint?: Platform["devEndpoint"]
  below: string | undefined
  enteredMiddleware: Set<object>
  rule: RouteRule
  matched: RouteRuleMatch
  errorFormat: "api" | "page"
  guardsFile: boolean
  checkedFile?: { response: Response | undefined }
  progress: "running" | "rewritten" | "closed"
}

export function createPass(
  context: Server,
  mode: Mode,
  request: Request,
  url: URL,
  event: HamurEvent,
  state: AnswerState,
  rewrite?: Rewrite,
): Pass {
  return {
    context,
    mode,
    request,
    url,
    event,
    state,
    rewrite,
    devEndpoint: rewrite ? undefined : state.platform.devEndpoint,
    found: context.matchContext.find(url.pathname, request.method),
    below: stripBase(url.pathname, context.setupContext.baseURL),
    progress: "running",
    enteredMiddleware: rewrite?.enteredMiddleware ?? new Set(),
    rule: NO_RULE.rule,
    matched: NO_RULE,
    errorFormat: "page",
    guardsFile: false,
  }
}

export async function runPass(pass: Pass): Promise<Response> {
  const { context, mode, request } = pass
  try {
    matchRules(pass)
    if (context.startError) throw context.startError.error
    if (!pass.rewrite) {
      const response = await openRequest(pass)
      if (response) return response
    }
    await checkAccess(pass)
    if (mode !== "renderPage" && context.custom && !SAFE_METHODS.has(request.method)) {
      if (!pass.rewrite && context.routing.revalidate) {
        const answer = await revalidated(pass)
        if (answer) return answer
      }
      originStep(pass)
    }
    return await runStages(pass)
  } catch (error) {
    return caught(pass, error)
  } finally {
    pass.progress = "closed"
    if (pass.checkedFile) discard(pass.checkedFile.response)
  }
}

async function openRequest(pass: Pass): Promise<Response | undefined> {
  const { context, event, request, mode } = pass
  const { setupContext } = context
  if (context.tenants || context.setupContext.runtime.name === "vercel") {
    try {
      await resolveRequestTenant(setupContext.tenants, event)
    } finally {
      const { admittedHost, ownOrigin } = eventInternals(event)
      if (admittedHost !== undefined || ownOrigin !== undefined) matchRules(pass)
      notePlatformKept(event, request)
    }
  }
  if (mode === "prerender") {
    const generated = await prerenderEntry(pass)
    if (generated) return generated
  } else {
    const gate = await setupContext.tenantSource?.gate?.(event)
    if (gate) return gate
    if (context.appKey && request.headers.has("cookie")) await readDraftMode(event, context.draftBuild)
  }

  // Dev tasks and discovery must be reachable before application middleware can refuse them.
  const task = context.endpoints.devTasks ? context.endpoints.taskEndpoint(event, pass.below ?? "") : undefined
  if (task) {
    pass.errorFormat = "api"
    return task
  }
  if (context.routing.runsStage("serverRoutes", event)) {
    const cron = context.setupContext.cronEndpoint?.(event, pass.below ?? "")
    if (cron) {
      pass.errorFormat = "api"
      pass.state.ownCacheControl = true
      return cron
    }
    if (context.endpoints.mcpMetadata) {
      pass.errorFormat = "api"
      const metadata = context.endpoints.mcpMetadata.serve(event, pass.url.pathname, context.setupContext.baseURL)
      if (metadata) return metadata
      pass.errorFormat = "page"
    }
  }
  await context.setupContext.hooks.callHook("request", event)
  return undefined
}

async function prerenderEntry({ context, event, request, url, rule }: Pass) {
  const { errorsContext } = context
  const { documentContext, pages } = context.rendering
  const entries = entriesAsk(request)
  if (entries) return entriesAnswer(context.setupContext, entries)
  if (isMarkedNotFound(request)) {
    if (!context.rendering.rootNotFound) throw context.rendering.noPage()
    eventStage(event).phase = "render"
    return rendered(errorsContext, event, async () =>
      responseHooks(documentContext, await context.rendering.render(event, rule, { marked: true }), event),
    )
  }
  eventStage(event).phase = "request"
  const status = markedErrorPage(request)
  if (status !== undefined)
    return rendered(errorsContext, event, async () =>
      responseHooks(
        documentContext,
        await errorResponse(context.errorsContext.errorPageContext, url, createError({ status }), event, false),
        event,
      ),
    )
  const redirect = markedRedirectPage(request)
  if (redirect && context.rendering.redirectPage !== undefined && pages)
    return rendered(errorsContext, event, async () =>
      responseHooks(documentContext, await pages.redirect(url, event, redirect), event),
    )
  return undefined
}

async function checkAccess(pass: Pass) {
  const { ipRestrictionRules, basicAuthRules } = pass.context.accessContext
  if (ipRestrictionRules.empty && basicAuthRules.empty) return
  const { runsStage } = pass.context.routing
  const { staticContext } = pass.context
  const { event, url, below } = pass
  const { files, builtAssets, builtBaseURL } = staticContext

  const asked = ruleRequest(pass.request, url, () => ownRequestURL(event).hostname)
  const access = accessStep(pass, below, asked)
  // Under a base moved at run time the server's own files also answer below the build's base, where the rules hold as well.
  const builtFile =
    files && builtAssets && url.pathname.startsWith(builtAssets)
      ? accessStep(pass, stripBase(url.pathname, builtBaseURL), asked)
      : undefined
  await builtFile?.check("file")
  pass.guardsFile = access.guardsFile || builtFile?.guardsFile === true
  if (access.fileDecides && runsStage("staticFiles", event)) {
    const response = await lookUpFile(pass)
    try {
      await access.check(response ? "file" : "route")
      pass.checkedFile = { response }
    } catch (error) {
      discard(response)
      throw error
    }
  } else await access.check("route")
}

const PAGES_ALONE: readonly StageName[] = ["pages", "notFound"]
async function runStages(pass: Pass): Promise<Response> {
  const { context, event } = pass
  const stages = pass.mode === "renderPage" ? PAGES_ALONE : context.order
  if (stages) {
    const run = async (index: number): Promise<Response> => {
      const name = stages[index]
      if (!name) return notFound(pass)
      if (pass.progress === "rewritten") throw new DiagnosticError(HAMUR_E2170, { name })
      return runStage(pass, name, () => run(index + 1))
    }
    return run(0)
  }
  const ran = new Set<StageName>()
  const unbind = bindSteps(event, (name, next) => {
    if (ran.has(name)) throw new DiagnosticError(HAMUR_E2110, { stage: name })
    ran.add(name)
    return runStage(pass, name, next)
  })
  try {
    const answer = await context.routing.appFetch(pass.request, {
      event,
      waitUntil: (promise) => event.waitUntil(promise),
    })
    if (!(answer instanceof Response))
      throw new DiagnosticError(HAMUR_E2111, { type: answer === null ? "null" : typeof answer })
    return answer
  } finally {
    unbind()
  }
}

async function runStage(pass: Pass, name: StageName, next: Next): Promise<Response> {
  requireOpenPass(pass, name)
  switch (name) {
    case "staticFiles":
      return staticFiles(pass, next)
    case "routeRules":
      return routeRules(pass, next)
    case "middleware":
      return middleware(pass, next)
    case "serverRoutes":
      return serverRoutes(pass, next)
    case "pages":
      return pages(pass, next)
    case "notFound":
      return notFound(pass)
  }
}

async function staticFiles(pass: Pass, next: Next) {
  if (!pass.found.file) return next()
  const { checkedFile } = pass
  const file = checkedFile ? checkedFile.response : await lookUpFile(pass)
  pass.checkedFile = undefined
  if (!file) return next()
  pass.state.file = true
  return file
}

async function routeRules(pass: Pass, next: Next): Promise<Response> {
  const { context, mode, event, rule } = pass
  if (!pass.rewrite) {
    if (mode === "request" && context.routing.maintenance) {
      const answer = await maintenanceStep(pass)
      if (answer) return answer
    }
    if (rule.cors) {
      const preflight = answerCors(event, corsPlan(rule.cors))
      if (preflight) return preflight
    }
    if (mode !== "prerender" && rule.rateLimit) await limitRate(pass, rule.rateLimit)
  }
  if (rule.bodyLimit !== undefined || pass.rewrite) {
    const state = eventInternals(event)
    state.maxBodySize = rule.bodyLimit ?? state.settings.maxBodySize
  }
  if (rule.timeout !== undefined && !pass.rewrite) armDeadline(event, rule.timeout)
  return withinDeadline(event, routeTarget(pass, next))
}

async function routeTarget(pass: Pass, next: Next): Promise<Response> {
  const { context, url, event, below, rule, matched } = pass
  if (!pass.rewrite && context.routing.revalidate) {
    const response = await revalidated(pass)
    if (response) return response
  }
  if (!context.custom) originStep(pass)
  if (functionIdOf(context.matchContext, url.pathname) !== undefined) return next()
  if (!pass.rewrite) {
    const listed =
      below === undefined
        ? undefined
        : context.setupContext.redirects?.get(redirectKey(below, context.routing.caseSensitive))
    if (listed)
      return new Response(null, { status: listed.status, headers: locationHeaders(listed.to, event.response.headers) })
    if (rule.redirect) {
      const redirect = ruleRedirect(matched, url.search, envTarget(matched, "redirect"))
      if (redirect)
        return new Response(null, {
          status: redirect.status,
          headers: locationHeaders(redirect.to, event.response.headers),
        })
    }
    if (context.reroutes) {
      const redirected = await reroute(pass, context.setupContext.baseURL)
      if (redirected) return redirected
    }
  }
  if (rule.rewrite) {
    const target = ruleRewrite(matched)
    if (target !== undefined) return rewriteTo(pass, target, pass)
  }
  if (rule.proxy) return ruleProxy(pass)
  return next()
}

async function middleware(pass: Pass, next: Next): Promise<Response> {
  const { context, event } = pass
  pass.errorFormat = "api"
  eventStage(event).phase = "middleware"
  if (context.setupContext.serverMiddleware.length || context.setupContext.serverTiming) {
    const answer = await runServerMiddleware(pass)
    if (answer) return answer
  }
  if (!context.setupContext.steps.length) return next()
  const matches = requestMatcher(pass.url.pathname, context.setupContext.baseURL, context.routing.caseSensitive)
  return runRequestList(event, pass.enteredMiddleware, context.setupContext.steps, next, {
    applies: (step) => matches(step, event.request.method),
    answer: (value) =>
      isRewrite(value)
        ? followRewrite(pass, value, pass)
        : isRedirect(value)
          ? context.routing.redirectAnswer(value, event, pass.url)
          : toResponse(value, event),
    after: withAddedHeaders,
    run: (step, work) => {
      const trace = sampledTrace(event)
      return trace ? inSpan(trace, "middleware " + step.name, { "hamur.middleware": step.name }, work) : work()
    },
  })
}

async function serverRoutes(pass: Pass, next: Next): Promise<Response> {
  const { context, event, found } = pass
  if (context.custom && !pass.rewrite && context.routing.revalidate) {
    const response = await revalidated(pass)
    if (response) return response
  }
  pass.errorFormat = "api"
  eventStage(event).phase = "route"
  if (pass.devEndpoint?.kind === "fn") return renderCall(pass, pass.devEndpoint.name, next)
  const endpoint = endpointResponse(pass)
  if (endpoint) return endpoint
  const terminal = found.selectRoute()
  if (terminal.kind === "malformed") throw createError({ status: 400 })
  if (terminal.kind === "handler") {
    if (terminal.negotiates) pass.state.negotiated = true
    if (!terminal.negotiates || !acceptsHtml(pass.request)) {
      const response = await runHandlerRoute(pass, terminal.route)
      return response ?? next()
    }
  }
  // A custom page matcher runs again at the method check.
  const method = found.selectRoute()
  if (method.kind === "options" || method.kind === "not allowed") {
    event.response.headers.set(
      "allow",
      method.kind === "not allowed" && pass.rule.cors ? method.allowWithOptions : method.allow,
    )
    if (method.kind === "options" && !pass.rule.cors)
      return new Response(null, { status: 204, headers: event.response.headers })
    throw createError({ status: 405 })
  }
  const id = functionIdOf(context.matchContext, pass.url.pathname)
  return renderCall(pass, id, next)
}

function renderCall(pass: Pass, id: string | undefined, next: Next) {
  pass.errorFormat = "page"
  eventStage(pass.event).phase = "render"
  return id === undefined ? next() : serverFunction(pass.context.serverFunctionContext, pass.event, id)
}

function endpointResponse(pass: Pass) {
  const { context, event, rule, below, request } = pass
  const { serverComponentContext } = context.endpoints
  const { baseURL, webManifest, openapi, graphql, synced } = context.setupContext
  const selected = pass.devEndpoint
  const component = selected?.kind === "components" ? selected.name : serverComponentNameOf(below)
  if (component !== undefined) return serverComponentRoute(serverComponentContext, event, request, component, rule)
  const island = selected?.kind === "islands" ? selected.name : serverIslandNameOf(below)
  if (island !== undefined) return serverIslandRoute(serverComponentContext, event, request, island, rule)
  const reads = request.method === "GET" || request.method === "HEAD"
  if (webManifest && reads && below === `/${MANIFEST_FILE}`) {
    const body = manifestBody(
      webManifest,
      context.rendering.siteOf(event) ?? context.setupContext.siteDefaults,
      baseURL,
    )
    return new Response(request.method === "HEAD" ? null : body, { headers: { "content-type": MANIFEST_TYPE } })
  }
  if (openapi && reads && below === openapi.path)
    return openapi.serve(event, context.setupContext.serverRoutes, baseURL)
  if (openapi?.ui && reads && below === openapi.ui.path) return openapi.ui.serve(event, baseURL)
  if (graphql && below === graphql.path) return graphql.serve(event)
  if (synced && request.method === "GET" && below === synced.path) {
    eventStage(event).route = synced.path
    return upgradeSocket(event, context.endpoints.syncedHooks(), "same")
  }
  if (!context.endpoints.devTasks) return context.endpoints.taskEndpoint(event, below ?? "")
}

async function pages(pass: Pass, next: Next): Promise<Response> {
  const { context, found, url, request, event, state } = pass
  const { caseSensitive, trailingSlash } = context.routing
  const { baseURL } = context.setupContext
  const { matchContext } = context
  pass.errorFormat = "page"
  eventStage(event).phase = "render"

  if (!caseSensitive) {
    const lowerCased = found.findCanonicalPath()
    if (lowerCased) {
      const path = stripBase(lowerCased, baseURL)
      if (pass.rewrite && path !== undefined) return rewriteTo(pass, path, pass)
      const to = redirectTarget(lowerCased + url.search)
      return new Response(null, { status: 301, headers: locationHeaders(to, event.response.headers) })
    }
  }
  if (!pass.rewrite && trailingSlash !== "ignore") {
    const slashed = found.findSlashRedirect()
    if (slashed)
      return new Response(null, {
        status: 308,
        headers: locationHeaders(redirectTarget(slashed + url.search), event.response.headers),
      })
  }
  const entry = found.matchPath()
  if (
    !entry.concrete &&
    (state.platform.fallthrough || (forwards(pass) && !state.negotiated) || !pageMayAnswer(matchContext, request, url))
  )
    return next()
  if (entry.malformed?.page) throw createError({ status: 400 })
  if (!found.matchPage()) return next()
  if (request.method !== "GET" && request.method !== "HEAD") {
    const form = await context.rendering.pages?.post(event, pass.rule)
    if (form) return form
  }
  return pageAnswer(pass)
}

async function notFound(pass: Pass): Promise<Response> {
  const { context, event, request, url, rule } = pass
  const { matchContext, errorsContext } = context
  const { runsStage } = context.routing
  const { documentContext, render } = context.rendering
  eventStage(event).phase = "render"
  // A custom pipeline can reach a miss directly from middleware or a handler.
  if (!context.custom || pass.mode === "renderPage") pass.errorFormat = "page"
  const concrete = runsStage("pages", event) && pass.found.matchPath().concrete
  if (forwards(pass) && !concrete && !pass.state.negotiated) return fallbackProxy(pass)
  if (pass.state.platform.fallthrough && !concrete) throw FALL_THROUGH

  if (!concrete && !pageMayAnswer(matchContext, request, url)) {
    pass.errorFormat = "api"
    throw createError({ status: 404 })
  }
  if (request.method !== "GET" && request.method !== "HEAD") throw createError({ status: 404 })
  if (runsStage("pages", event)) return pageAnswer(pass)
  if (pass.found.matchPath().malformed?.page) throw createError({ status: 400 })
  if (!pass.found.matchPage()) return pageAnswer(pass)
  return rendered(errorsContext, event, async () =>
    responseHooks(documentContext, await render(event, rule, { lostOnly: true }), event),
  )
}

function canRender({ found, mode }: Pass) {
  if (found.hasCustomMatchers) return true
  const terminal = found.selectRoute()
  const entry = found.matchPath()
  if (mode !== "renderPage" && terminal.kind !== "none" && !(terminal.kind === "handler" && terminal.negotiates))
    return false
  return entry.page !== undefined || entry.malformed?.page === true
}

async function caught(pass: Pass, error: unknown): Promise<Response> {
  if (error === FALL_THROUGH) throw error
  const { errorsContext } = pass.context
  const { request, event, url } = pass
  if (!isRewrite(error)) {
    eventStage(event).phase ??= "request"
    return failed(errorsContext, error, request, event, url, pass.errorFormat)
  }
  try {
    return await followRewrite(pass, error, pass.rewrite?.waitingPass)
  } catch (refused) {
    return failed(errorsContext, refused, request, event, url, "api")
  }
}

export const NO_RULE: RouteRuleMatch = /* @__PURE__ */ Object.freeze({
  rule: /* @__PURE__ */ Object.freeze({}),
  matches: [],
})

/** Makes `matched` the rule of the pass: what its steps, its answer and `getRouteRules(event)` read. */
function setRule(pass: Pass, matched: RouteRuleMatch): void {
  const { context, event, state } = pass
  const { rule, matches } = matched
  const internals = eventInternals(event)
  pass.matched = matched
  pass.rule = rule
  internals.routeRule = rule
  internals.frozenRouteRule = undefined
  if (rule.prerender === "shell" && canRender(pass) && !isPrerender(pass.request)) state.shell = true
  if (pass.rewrite) state.targetRule = rule
  else {
    state.matched = matched
    if (context.setupContext.dev)
      internals.cachePattern = cachesAnswers(rule)
        ? matches.findLast((entry) => cachesAnswers(entry.rule))?.pattern
        : undefined
  }
}

/** Matches the route rules by the request's host as `ownRequestURL` gives it, which the tenant step may change. */
function matchRules(pass: Pass): void {
  const { below, request, url, event } = pass
  setRule(
    pass,
    below === undefined
      ? NO_RULE
      : pass.context.routing.rules.match(
          below,
          ruleRequest(request, url, () => ownRequestURL(event).hostname),
        ),
  )
}

/** Refuses what app code asks for once this pass, or one that waits for it, is answered. */
function requireOpenPass(pass: Pass | undefined, name: StageName): void {
  for (let current = pass; current; current = current.rewrite?.waitingPass)
    if (current.progress === "closed") throw new DiagnosticError(HAMUR_E2170, { name })
}

/** A rewrite thrown out of a pass answers its caller directly. Only a stage still awaiting the target can close it. */
async function rewriteTo(pass: Pass, to: string, waitingPass: Pass | undefined, status?: number): Promise<Response> {
  requireOpenPass(waitingPass, "staticFiles")
  const { context, url, event, rewrite, request } = pass
  const { baseURL } = context.setupContext
  const { apiErrors } = context.errorsContext
  const visited: [string, ...string[]] = rewrite?.visited ?? [
    `${stripBase(url.pathname, baseURL) ?? url.pathname}${url.search}`,
  ]
  const path = rewriteQuery(rewriteTarget(to), url.search)
  if (visited.includes(path) || visited.length > MAX_REWRITES) {
    const loop = rewriteLoopError([...visited, path], 508)
    apiErrors.add(loop)
    throw loop
  }
  const target = new URL(`${url.origin}${baseURL.replace(/\/+$/, "")}${path}`)
  if (target.origin !== url.origin || stripBase(target.pathname, baseURL) === undefined)
    throw new DiagnosticError(HAMUR_E2109, { path, baseURL })
  const next = await rewriteRequest(request, target, event, waitingPass)
  requireOpenPass(waitingPass, "staticFiles")
  keepCaller(request, next)
  event.request = next
  eventInternals(event).actionCall = () => actionCallOf(context.matchContext, next)
  event.url = target
  event.params = {}
  if (status !== undefined) event.response.status = status
  pass.state.rewritten = { from: visited[0], to: path }
  eventStage(event).phase = "request"
  if (pass.progress === "running") pass.progress = "rewritten"
  return runPass(
    createPass(context, pass.mode, next, new URL(next.url), event, pass.state, {
      visited: [...visited, path],
      enteredMiddleware: pass.enteredMiddleware,
      waitingPass,
    }),
  )
}

async function rewriteRequest(request: Request, target: URL, event: HamurEvent, waitingPass: Pass | undefined) {
  const init: RequestInit & { duplex?: "half" } = {
    method: request.method,
    headers: request.headers,
    signal: request.signal,
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    const { body } = eventInternals(event)
    if (typeof body === "object") {
      const bytes = await body
      requireOpenPass(waitingPass, "staticFiles")
      if (bytes) init.body = new Uint8Array(bytes)
    } else {
      if (request.bodyUsed || request.body?.locked) throw alreadyRead()
      init.body = request.body
    }
    if (init.body) init.duplex = "half"
  }
  return carryMarks(request, new Request(target, init))
}

const followRewrite = (pass: Pass, value: HamurRewrite, waitingPass: Pass | undefined) =>
  rewriteTo(pass, rewriteAppPath(value, pass.context.setupContext.routes), waitingPass, value.status)

async function reroute(pass: Pass, baseURL: string): Promise<Response | undefined> {
  const { url, below } = pass
  const mapped = await rerouteInput(url, baseURL)
  if (mapped !== undefined && rewriteQuery(rewriteTarget(mapped), url.search) !== `${below}${url.search}`)
    return await rewriteTo(pass, mapped, pass)
  return undefined
}
