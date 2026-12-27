import { currentOf, requestOf, type RequestInput } from "../../shared/request-input.ts"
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
import { corsPlan } from "../../shared/cors-plan.ts"
import { armDeadline, withinDeadline } from "../../server/deadline.ts"
import { readDraftMode } from "../../server/draft.ts"
import {
  inputOf,
  eventInternals,
  eventStage,
  type AnswerMarks,
  type EventStage,
  type HamurEvent,
} from "../../server/event.ts"
import { acceptsHtml, toResponse } from "../../server/handler.ts"
import { SAFE_METHODS } from "../../server/origin.ts"
import type { ServerMetrics } from "../../server/telemetry/metrics.ts"
import { keepCaller } from "../../server/telemetry/request-id.ts"
import { spanResult, type TraceState } from "../../server/telemetry/trace.ts"
import { resolveRequestTenant } from "../../server/tenant-source.ts"
import { ownRequestURL } from "../../server/utils.ts"
import { upgradeSocket } from "../../server/websocket.ts"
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

import { mayRunHook } from "../../hooks/index.ts"
import { responseHooks } from "./document.ts"
import { errorResponse } from "./error-page.ts"
import { entriesAnswer } from "./entries.ts"
import { FALL_THROUGH, rendered, failed } from "./errors.ts"
import { type Mode, type Server } from "./facts.ts"
import type { Found } from "./find.ts"
import { actionCallOf, functionIdOf, pageMayAnswer } from "./match.ts"

import { noteFile, noteNegotiated, noteShell, type RequestNotes } from "./notes.ts"
import { withAddedHeaders, type Platform } from "./response.ts"
import { serverComponentRoute, serverIslandRoute } from "./server-component.ts"
import { serverFunction } from "./server-function.ts"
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
  ruleProxy,
  fallbackProxy,
} from "./steps.ts"
import { lookUpFile } from "./static.ts"
import { sampledTrace } from "./tracing.ts"
interface Rewrite {
  visited: [string, ...string[]]
  entered: Set<object>
  /** A deadline on an enclosing pass also closes its target. */
  within: Pass | undefined
}

/** What the answer of a request is made with beside its event; `matched` is the request's own rule, not a rewrite target's, `NO_RULE` until rule matching. */
export interface AnswerState extends RequestNotes, AnswerMarks, EventStage {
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
  input: RequestInput
  url: URL
  event: HamurEvent
  state: AnswerState
  found: Found
  rewrite?: Rewrite
  below: string | undefined
  entered: Set<object>
  rule: RouteRule
  matched: RouteRuleMatch
  requestHook: boolean
  api: boolean
  guardsFile: boolean
  checkedFile?: { response: Response | undefined }
  closed?: boolean
  rewritten?: boolean
}

export function createPass(
  context: Server,
  mode: Mode,
  input: RequestInput,
  url: URL,
  event: HamurEvent,
  state: AnswerState,
  rewrite?: Rewrite,
): Pass {
  return {
    context,
    mode,
    input,
    url,
    event,
    state,
    rewrite,
    requestHook: mayRunHook(context.hooks, "request"),
    found: context.matchContext.find(url.pathname, input.method),
    below: stripBase(url.pathname, context.baseURL),
    entered: rewrite?.entered ?? new Set(),
    rule: NO_RULE.rule,
    matched: NO_RULE,
    api: false,
    guardsFile: false,
  }
}

export async function runPass(ctx: Pass): Promise<Response> {
  const { context, mode, input } = ctx
  try {
    matchRules(ctx)
    if (context.startError) throw context.startError.error
    if (!ctx.rewrite) {
      const response = await openRequest(ctx)
      if (response) return response
    }
    const { ipRestrictionRules, basicAuthRules } = context.accessContext
    if (!ipRestrictionRules.empty || !basicAuthRules.empty) await checkAccess(ctx)
    if (mode !== "renderPage" && context.custom && !SAFE_METHODS.has(input.method)) {
      if (!ctx.rewrite && context.revalidate) {
        const answer = await revalidated(ctx)
        if (answer) return answer
      }
      originStep(ctx)
    }
    return await runStages(ctx)
  } catch (error) {
    return caught(ctx, error)
  } finally {
    ctx.closed = true
    if (ctx.checkedFile?.response?.body) await ctx.checkedFile.response.body.cancel().catch(() => {})
  }
}

async function openRequest(ctx: Pass): Promise<Response | undefined> {
  const { context, event, input, mode } = ctx
  const { setupContext } = context
  if (context.tenants || context.runtime.name === "vercel") {
    try {
      await resolveRequestTenant(setupContext.tenants, event)
    } finally {
      const { admittedHost, ownOrigin } = eventInternals(event)
      if (admittedHost !== undefined || ownOrigin !== undefined) matchRules(ctx)
      const current = currentOf(input)
      if (current) notePlatformKept(event, current)
    }
  }
  if (mode === "prerender") {
    const generated = await prerenderEntry(ctx)
    if (generated) return generated
  } else {
    const gate = await setupContext.tenantSource?.gate?.(event)
    if (gate) return gate
    if (context.appKey && input.headers.has("cookie")) await readDraftMode(event, context.draftBuild)
  }

  // Dev tasks and discovery must be reachable before application middleware can refuse them.
  const task = context.devTasks ? context.taskEndpoint(event, ctx.below ?? "") : undefined
  if (task) {
    ctx.api = true
    return task
  }
  if (context.runsStage("serverRoutes", event)) {
    const cron = context.cronEndpoint?.(event, ctx.below ?? "")
    if (cron) {
      ctx.api = true
      ctx.state.ownCacheControl = true
      return cron
    }
    if (context.mcpMetadata) {
      ctx.api = true
      const metadata = context.mcpMetadata.serve(event, ctx.url.pathname, context.baseURL)
      if (metadata) return metadata
      ctx.api = false
    }
  }
  if (ctx.requestHook) await context.hooks.callHook("request", event)
  return undefined
}

async function prerenderEntry({ context, event, input, url, rule }: Pass) {
  const { rootNotFound, errorsContext, documentContext, errorPageContext, render, at, noPage, redirectPage, pages } =
    context
  const request = requestOf(input)
  const entries = entriesAsk(request)
  if (entries) return entriesAnswer(context, entries)
  if (isMarkedNotFound(request)) {
    if (!rootNotFound) throw noPage()
    at(event, "render")
    return rendered(errorsContext, event, async () =>
      responseHooks(documentContext, await render(event, rule, { marked: true }), event),
    )
  }
  at(event, "request")
  const status = markedErrorPage(request)
  if (status !== undefined)
    return rendered(errorsContext, event, async () =>
      responseHooks(
        documentContext,
        await errorResponse(errorPageContext, url, createError({ status }), event, false),
        event,
      ),
    )
  const redirect = markedRedirectPage(request)
  if (redirect && redirectPage !== undefined && pages)
    return rendered(errorsContext, event, async () =>
      responseHooks(documentContext, await pages.redirect(url, event, redirect), event),
    )
  return undefined
}

async function checkAccess(ctx: Pass) {
  const { runsStage, staticContext } = ctx.context
  const { event, url, below } = ctx
  const { files, builtAssets, builtBaseURL } = staticContext

  const asked = ruleRequest(ctx.input, url, () => ownRequestURL(event).hostname)
  const access = accessStep(ctx, below, asked)
  // Under a base moved at run time the server's own files also answer below the build's base, where the rules hold as well.
  const builtFile =
    files && builtAssets && url.pathname.startsWith(builtAssets)
      ? accessStep(ctx, stripBase(url.pathname, builtBaseURL), asked)
      : undefined
  await builtFile?.check("file")
  ctx.guardsFile = access.guardsFile || builtFile?.guardsFile === true
  if (access.fileDecides && runsStage("staticFiles", event)) {
    const response = await lookUpFile(ctx)
    try {
      await access.check(response ? "file" : "route")
      ctx.checkedFile = { response }
    } catch (error) {
      await response?.body?.cancel()
      throw error
    }
  } else await access.check("route")
}

const PAGES_ALONE: readonly StageName[] = ["pages", "notFound"]
async function runStages(ctx: Pass): Promise<Response> {
  const { context, event } = ctx
  const stages = ctx.mode === "renderPage" ? PAGES_ALONE : context.order
  if (stages) {
    const run = async (index: number): Promise<Response> => {
      const name = stages[index]
      if (!name) return notFound(ctx)
      return runStage(ctx, name, () => run(index + 1))
    }
    return run(0)
  }
  const ran = new Set<StageName>()
  const unbind = bindSteps(event, (name, next) => {
    if (ran.has(name)) throw new DiagnosticError(HAMUR_E2110, { stage: name })
    ran.add(name)
    return runStage(ctx, name, next)
  })
  try {
    const answer = await context.appFetch(requestOf(ctx.input), {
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

async function runStage(ctx: Pass, name: StageName, next: Next): Promise<Response> {
  if (ctx.rewritten) throw new DiagnosticError(HAMUR_E2170, { name })
  refuseOnceClosed(ctx, name)
  switch (name) {
    case "staticFiles":
      return staticFiles(ctx, next)
    case "routeRules":
      return routeRules(ctx, next)
    case "middleware":
      return middleware(ctx, next)
    case "serverRoutes":
      return serverRoutes(ctx, next)
    case "pages":
      return pages(ctx, next)
    case "notFound":
      return notFound(ctx)
  }
}

async function staticFiles(ctx: Pass, next: Next) {
  if (!ctx.found.file) return next()
  const { checkedFile } = ctx
  // Concurrent request hooks must start before the first file read.
  if (!checkedFile && ctx.requestHook) await Promise.resolve()
  const file = checkedFile ? checkedFile.response : await lookUpFile(ctx)
  ctx.checkedFile = undefined
  if (!file) return next()
  noteFile(ctx.event)
  return file
}

async function routeRules(ctx: Pass, next: Next): Promise<Response> {
  const { context, mode, event, rule } = ctx
  if (!ctx.rewrite) {
    if (mode === "request" && context.maintenance) {
      const answer = await maintenanceStep(ctx)
      if (answer) return answer
    }
    if (rule.cors) {
      const preflight = answerCors(event, corsPlan(rule.cors === true ? {} : rule.cors))
      if (preflight) return preflight
    }
    if (mode !== "prerender" && rule.rateLimit) await limitRate(ctx, rule.rateLimit)
  }
  if (rule.bodyLimit !== undefined) eventInternals(event).maxBodySize = rule.bodyLimit
  else if (ctx.rewrite) eventInternals(event).maxBodySize = context.bodyLimit
  if (rule.timeout !== undefined && !ctx.rewrite) armDeadline(event, rule.timeout)
  return withinDeadline(event, routeTarget(ctx, next))
}

async function routeTarget(ctx: Pass, next: Next): Promise<Response> {
  const { context, url, event, below, rule, matched } = ctx
  if (!ctx.rewrite && context.revalidate) {
    const response = await revalidated(ctx)
    if (response) return response
  }
  if (!context.custom) originStep(ctx)
  if (functionIdOf(context.matchContext, url.pathname) !== undefined) return next()
  if (!ctx.rewrite) {
    const listed = below === undefined ? undefined : context.redirects?.get(redirectKey(below, context.caseSensitive))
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
      const redirected = await reroute(ctx, context.baseURL)
      if (redirected) return redirected
    }
  }
  if (rule.rewrite) {
    const target = ruleRewrite(matched)
    if (target !== undefined) return rewriteTo(ctx, target, ctx)
  }
  if (rule.proxy) return ruleProxy(ctx, rule.proxy)
  return next()
}

async function middleware(ctx: Pass, next: Next): Promise<Response> {
  const { context, event } = ctx
  ctx.api = true
  context.at(event, "middleware")
  if (context.serverMiddleware.length || context.setupContext.serverTiming) {
    const answer = await runServerMiddleware(ctx)
    if (answer) return answer
  }
  if (!context.steps.length) return next()
  const matches = requestMatcher(ctx.url.pathname, context.baseURL, context.caseSensitive)
  return runRequestList(event, ctx.entered, context.steps, next, {
    applies: (step) => matches(step, inputOf(event).method),
    answer: (value) =>
      isRewrite(value)
        ? rewritten(ctx, value, ctx)
        : isRedirect(value)
          ? context.redirectAnswer(value, event, ctx.url)
          : toResponse(value, event),
    after: withAddedHeaders,
    run: (step, work) => {
      const trace = sampledTrace(event)
      return trace ? spanResult(trace, "middleware " + step.name, { "hamur.middleware": step.name }, work) : work()
    },
  })
}

async function serverRoutes(ctx: Pass, next: Next): Promise<Response> {
  const { context, event, found } = ctx
  if (context.custom && !ctx.rewrite && context.revalidate) {
    const response = await revalidated(ctx)
    if (response) return response
  }
  ctx.api = true
  context.at(event, "route")
  const endpoint = endpointResponse(ctx)
  if (endpoint) return endpoint
  const { terminal } = found
  if (terminal.kind === "malformed") throw createError({ status: 400 })
  if (terminal.kind === "handler") {
    if (terminal.negotiates) noteNegotiated(event)
    if (!terminal.negotiates || !acceptsHtml(ctx.input)) {
      const response = await runHandlerRoute(ctx, terminal.route)
      return response ?? next()
    }
  }
  // A custom page matcher runs again at the method check.
  const method = found.terminal
  if (method.kind === "options" || method.kind === "not allowed") {
    event.response.headers.set(
      "allow",
      method.kind === "not allowed" && ctx.rule.cors ? method.allowWithOptions : method.allow,
    )
    if (method.kind === "options" && !ctx.rule.cors)
      return new Response(null, { status: 204, headers: event.response.headers })
    throw createError({ status: 405 })
  }
  const id = functionIdOf(context.matchContext, ctx.url.pathname)
  ctx.api = false
  context.at(event, "render")
  if (id === undefined) return next()
  return serverFunction(context.serverFunctionContext, event, id)
}

function endpointResponse(ctx: Pass) {
  const { context, event, rule, below, input: request } = ctx
  const {
    serverComponentContext,
    webManifest,
    siteOf,
    siteDefaults,
    baseURL,
    openapi,
    serverRoutes,
    graphql,
    synced,
    syncedHooks,
    devTasks,
    taskEndpoint,
  } = context
  const component = serverComponentNameOf(below)
  if (component !== undefined)
    return serverComponentRoute(serverComponentContext, event, requestOf(request), component, rule)
  const island = serverIslandNameOf(below)
  if (island !== undefined) return serverIslandRoute(serverComponentContext, event, requestOf(request), island, rule)
  const reads = request.method === "GET" || request.method === "HEAD"
  if (webManifest && reads && below === `/${MANIFEST_FILE}`) {
    const body = manifestBody(webManifest, siteOf(event) ?? siteDefaults, baseURL)
    return new Response(request.method === "HEAD" ? null : body, { headers: { "content-type": MANIFEST_TYPE } })
  }
  if (openapi && reads && below === openapi.path) return openapi.serve(event, serverRoutes, baseURL)
  if (openapi?.ui && reads && below === openapi.ui.path) return openapi.ui.serve(event, baseURL)
  if (graphql && below === graphql.path) return graphql.serve(event)
  if (synced && request.method === "GET" && below === synced.path) {
    eventStage(event).route = synced.path
    return upgradeSocket(event, syncedHooks(), "same")
  }
  if (!devTasks) return taskEndpoint(event, below ?? "")
}

async function pages(ctx: Pass, next: Next): Promise<Response> {
  const { context, found, url, input, event, state } = ctx
  const { caseSensitive, baseURL, trailingSlash, matchContext } = context
  ctx.api = false
  context.at(event, "render")

  if (!caseSensitive) {
    const { lowerCased } = found
    if (lowerCased) {
      const path = stripBase(lowerCased, baseURL)
      if (ctx.rewrite && path !== undefined) return rewriteTo(ctx, path, ctx)
      const to = redirectTarget(lowerCased + url.search)
      return new Response(null, { status: 301, headers: locationHeaders(to, event.response.headers) })
    }
  }
  if (!ctx.rewrite && trailingSlash !== "ignore") {
    const { slashed } = found
    if (slashed)
      return new Response(null, {
        status: 308,
        headers: locationHeaders(redirectTarget(slashed + url.search), event.response.headers),
      })
  }
  const { entry } = found
  if (
    !entry.concrete &&
    (state.platform.fallthrough || (forwards(ctx) && !state.negotiated) || !pageMayAnswer(matchContext, input, url))
  )
    return next()
  if (entry.malformed?.page) throw createError({ status: 400 })
  if (!found.page) return next()
  if (input.method !== "GET" && input.method !== "HEAD") {
    const form = await context.pages?.post(event, ctx.rule)
    if (form) return form
  }
  return pageAnswer(ctx)
}

async function notFound(ctx: Pass): Promise<Response> {
  const { context, event, input: request, url, rule } = ctx
  const { matchContext, runsStage, errorsContext, documentContext, render, fallbackPrefix } = context
  context.at(event, "render")
  // A custom pipeline can reach a miss directly from middleware or a handler.
  if (!context.custom || ctx.mode === "renderPage") ctx.api = false
  const concrete = runsStage("pages", event) && ctx.found.entry.concrete
  if (fallbackPrefix !== undefined && forwards(ctx) && !concrete && !ctx.state.negotiated)
    return fallbackProxy(ctx, fallbackPrefix)
  if (ctx.state.platform.fallthrough && !concrete) throw FALL_THROUGH

  if (!concrete && !pageMayAnswer(matchContext, request, url)) {
    ctx.api = true
    throw createError({ status: 404 })
  }
  if (request.method !== "GET" && request.method !== "HEAD") throw createError({ status: 404 })
  if (runsStage("pages", event)) return pageAnswer(ctx)
  if (ctx.found.entry.malformed?.page) throw createError({ status: 400 })
  if (!ctx.found.page) return pageAnswer(ctx)
  return rendered(errorsContext, event, async () =>
    responseHooks(documentContext, await render(event, rule, { lostOnly: true }), event),
  )
}

function canRender({ found, mode }: Pass) {
  if (found.asksApp) return true
  const { terminal, entry } = found
  if (mode !== "renderPage" && terminal.kind !== "none" && !(terminal.kind === "handler" && terminal.negotiates))
    return false
  return entry.page !== undefined || entry.malformed?.page === true
}

async function caught(ctx: Pass, error: unknown): Promise<Response> {
  if (error === FALL_THROUGH) throw error
  const { errorsContext } = ctx.context
  const { input: request, event, url } = ctx
  if (!isRewrite(error)) {
    eventStage(event).phase ??= "request"
    return failed(errorsContext, error, request, event, url, ctx.api)
  }
  try {
    return await rewritten(ctx, error, ctx.rewrite?.within)
  } catch (refused) {
    return failed(errorsContext, refused, request, event, url, true)
  }
}

export const NO_RULE: RouteRuleMatch = /* @__PURE__ */ Object.freeze({
  rule: /* @__PURE__ */ Object.freeze({}),
  matches: [],
})

/** Makes `matched` the rule of the pass: what its steps, its answer and `getRouteRules(event)` read. */
function setRule(ctx: Pass, matched: RouteRuleMatch): void {
  const { context, event, state } = ctx
  const { rule, matches } = matched
  const internals = eventInternals(event)
  ctx.matched = matched
  ctx.rule = rule
  internals.routeRule = rule
  internals.frozenRouteRule = undefined
  if (rule.prerender === "shell" && canRender(ctx) && !isPrerender(ctx.input)) noteShell(event)
  if (ctx.rewrite) state.targetRule = rule
  else {
    state.matched = matched
    if (context.dev)
      internals.cachePattern = cachesAnswers(rule)
        ? matches.findLast((entry) => cachesAnswers(entry.rule))?.pattern
        : undefined
  }
}

/** Matches the route rules by the request's host as `ownRequestURL` gives it, which the tenant step may change. */
function matchRules(ctx: Pass): void {
  const { below, input: request, url, event } = ctx
  setRule(
    ctx,
    below === undefined
      ? NO_RULE
      : ctx.context.rules.match(
          below,
          ruleRequest(request, url, () => ownRequestURL(event).hostname),
        ),
  )
}

/** Refuses what app code asks for once this pass, or one that waits for it, is answered. */
function refuseOnceClosed(ctx: Pass | undefined, name: StageName): void {
  for (let pass = ctx; pass; pass = pass.rewrite?.within)
    if (pass.closed) throw new DiagnosticError(HAMUR_E2170, { name })
}

/** `within` is `ctx` where one of its stages waits for the answer, and the pass around it where its stages have settled. */
async function rewriteTo(ctx: Pass, to: string, within: Pass | undefined, status?: number): Promise<Response> {
  refuseOnceClosed(within, "staticFiles")
  const { context, url, event, rewrite } = ctx
  const request = requestOf(ctx.input)
  const { baseURL, apiErrors } = context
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
  const next = await rewriteRequest(request, target, event, within)
  refuseOnceClosed(within, "staticFiles")
  keepCaller(request, next)
  event.request = next
  eventInternals(event).actionCall = () => actionCallOf(context.matchContext, next)
  event.url = target
  event.params = {}
  if (status !== undefined) event.response.status = status
  ctx.state.rewritten = { from: visited[0], to: path }
  context.at(event, "request")
  ctx.rewritten = true
  return runPass(
    createPass(context, ctx.mode, next, new URL(next.url), event, ctx.state, {
      visited: [...visited, path],
      entered: ctx.entered,
      within,
    }),
  )
}

async function rewriteRequest(request: Request, target: URL, event: HamurEvent, within: Pass | undefined) {
  const init: RequestInit & { duplex?: "half" } = {
    method: request.method,
    headers: request.headers,
    signal: request.signal,
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    const { rawBody } = eventInternals(event)
    if (rawBody) {
      const bytes = await rawBody
      refuseOnceClosed(within, "staticFiles")
      if (bytes) init.body = new Uint8Array(bytes)
    } else {
      if (request.bodyUsed || request.body?.locked) throw alreadyRead()
      init.body = request.body
    }
    if (init.body) init.duplex = "half"
  }
  return carryMarks(request, new Request(target, init))
}

const rewritten = (ctx: Pass, value: HamurRewrite, within: Pass | undefined) =>
  rewriteTo(ctx, rewriteAppPath(value, ctx.context.routes), within, value.status)

async function reroute(ctx: Pass, baseURL: string): Promise<Response | undefined> {
  const { url, below } = ctx
  const mapped = await rerouteInput(url, baseURL)
  if (mapped !== undefined && rewriteQuery(rewriteTarget(mapped), url.search) !== `${below}${url.search}`)
    return await rewriteTo(ctx, mapped, ctx)
  return undefined
}
