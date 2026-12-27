import { isRedirect } from "../../app/redirect.ts"
import type { RouteRule } from "../../config/types.ts"
import { implicitTags } from "../../server/cache-tag.ts"
import { corsHeaders } from "../../server/cors.ts"
import { requestNonce } from "../../server/csp.ts"
import { skipsCaches } from "../../server/draft.ts"
import { eventInternals, eventStage, type HamurEvent } from "../../server/event.ts"
import { handlerAnswer, runHandler, withWrittenHeaders, type EventHandler } from "../../server/handler.ts"
import { maintenanceAnswer } from "../../server/maintenance.ts"
import { originCheck as checkOrigin, SAFE_METHODS } from "../../server/origin.ts"
import { limitByRule } from "../../server/rate-limit.ts"
import { loadHandler, type LazyServerRoute } from "../../server/routes.ts"
import { addServerTiming } from "../../server/telemetry/server-timing.ts"
import { spanResult } from "../../server/telemetry/trace.ts"
import { DiagnosticError } from "../../shared/diagnostic-link.ts"
import { HAMUR_E2482 } from "../../shared/diagnostics/server/HAMUR_E2482.ts"
import { fillEnvTarget } from "../../shared/env-ref.ts"
import { cachesAnswers, ruleTarget, type RouteRuleMatch } from "../../shared/route-rules.ts"
import { envValue } from "../env.ts"
import {
  pageCache,
  keptInFunction,
  noteBypass,
  collectsTags,
  withSeedTags,
  askedPath,
  routeName,
  routeCache,
  answersPerCaller,
} from "./cache.ts"
import { responseHooks } from "./document.ts"
import { rendered } from "./errors.ts"
import { pageRequest, type Found } from "./find.ts"
import { functionIdOf } from "./match.ts"
import { noteKeptByCdnAlone, noteProxied } from "./notes.ts"
import type { Pass } from "./dispatch.ts"
import { withHeaders, withStepHeaders, proxy } from "./response.ts"
import { functionReply, routeHandler } from "./server-function.ts"
import { sampledTrace, timed } from "./tracing.ts"

/** Fills a target's leading `{env:NAME}` from the value `app/env.ts` read at start, for the key whose rule set it. */
export const envTarget =
  (matched: RouteRuleMatch, kind: "redirect" | "proxy") =>
  (to: string): string =>
    fillEnvTarget(
      to,
      envValue,
      (name, reason) =>
        new DiagnosticError(HAMUR_E2482, {
          key: JSON.stringify(matched.matches.findLast((entry) => entry.rule[kind] !== undefined)?.pattern ?? ""),
          kind,
          name: JSON.stringify(name),
          reason,
        }),
    )

export function originStep(pass: Pass): void {
  if (SAFE_METHODS.has(pass.input.method)) return
  const { originCheck } = pass.context.routing
  if (originCheck) {
    pass.answerErrorsAsApi = true
    checkOrigin(pass.event, pass.rule, originCheck)
    pass.answerErrorsAsApi = false
  }
}

// Before the origin check, which it is exempt from: it reads no cookie
export async function revalidated(pass: Pass): Promise<Response | undefined> {
  const { event, below } = pass
  const { runsStage, revalidate } = pass.context.routing
  const { setupContext } = pass.context
  const answer = runsStage("serverRoutes", event)
    ? revalidate?.(event, below, setupContext.revalidateSecret)
    : undefined
  if (!answer) return undefined
  pass.answerErrorsAsApi = true
  pass.state.ownCacheControl = true
  return answer
}

export const forwards = ({ context, mode, rewrite }: Pass) =>
  context.routing.fallbackPrefix !== undefined && mode === "request" && !rewrite

/** A route-rule cache may answer without rendering, so the page's path is noted here for `http.route`. */
function notePageRoute(event: HamurEvent, found: Found): void {
  const page = found.matchPage()
  if (page || !found.matchPath().malformed?.page) eventStage(event).route = page?.chain.at(-1)?.path
}

export async function pageAnswer(pass: Pass): Promise<Response> {
  const { event, rule, input: request, context } = pass
  const { pageAsk } = pass.state
  const { cacheContext, setupContext, errorsContext } = context
  const { documentContext, render } = context.rendering
  // A nonce page is rendered for its own request and never kept, so it neither reads nor refreshes an entry.
  const kept = keptInFunction(cacheContext, event, rule)
  const cached = requestNonce(event) || pageAsk ? undefined : pageCache(cacheContext, rule, request, kept)
  if (!requestNonce(event) && !kept && !skipsCaches(event) && !pageAsk) noteKeptByCdnAlone(event)
  if (!cached) noteBypass(cacheContext, event, rule, request)
  if (cached && setupContext.metrics) notePageRoute(event, pass.found)
  return await rendered(errorsContext, event, async () =>
    responseHooks(
      documentContext,
      await (cached
        ? runHandler(cached, event)
        : withSeedTags(
            cacheContext,
            event,
            () => render(event, rule, pageRequest(pass.found)),
            () =>
              implicitTags(askedPath(cacheContext, event), {
                route: routeName(cacheContext, event),
                layouts: true,
              }),
          )),
      event,
    ),
  )
}

export async function runHandlerRoute(pass: Pass, route: LazyServerRoute): Promise<Response | undefined> {
  const { context, event, input, rule } = pass
  const { setupContext, serverFunctionContext, cacheContext } = context
  event.params = pass.found.params
  if (setupContext.metrics || route.fn.websocket) eventStage(event).route = route.path
  const handler = routeHandler(serverFunctionContext, route)
  let chosen: EventHandler = handler
  if ((input.method === "GET" || input.method === "HEAD") && cachesAnswers(rule)) {
    const kept = keptInFunction(cacheContext, event, rule)
    const cached = routeCache(cacheContext, route, handler, rule, input, kept)
    if (!kept && !skipsCaches(event)) noteKeptByCdnAlone(event)
    if (cached !== handler && !(await answersPerCaller(route))) chosen = cached
    else if (!route.fn.websocket) noteBypass(cacheContext, event, rule, input)
  }

  const invoke = () => (chosen === handler ? handler.handler(event) : handlerAnswer(chosen, event))
  const answer = () =>
    collectsTags(cacheContext, event)
      ? withSeedTags(cacheContext, event, invoke, () => implicitTags(askedPath(cacheContext, event), { layouts: true }))
      : invoke()
  const run = () => (setupContext.serverTiming ? timed(event, "handler", answer) : answer())
  const trace = sampledTrace(event)
  const response = await (trace ? spanResult(trace, "handler " + route.path, { "http.route": route.path }, run) : run())
  if (eventInternals(event).passedOn) return undefined
  return chosen === handler ? withWrittenHeaders(response, event.response.headers) : response
}

export async function runServerMiddleware({ event, entered, url, context }: Pass) {
  const { setupContext } = context
  const { serverMiddleware } = context.setupContext
  const { redirectAnswer } = context.routing
  const trace = sampledTrace(event)
  const start = setupContext.serverTiming ? performance.now() : 0
  let response: Response | undefined
  for (const entry of serverMiddleware) {
    if (entered.has(entry)) continue
    entered.add(entry)
    const invoke = async () => {
      try {
        return await handlerAnswer(await loadHandler(entry), event, "next")
      } catch (error) {
        if (isRedirect(error)) return redirectAnswer(error, event, url)
        throw error
      }
    }
    response = await (trace
      ? spanResult(trace, "middleware " + entry.name, { "hamur.middleware": entry.name }, invoke)
      : invoke())
    if (response) break
  }
  if (setupContext.serverTiming) addServerTiming(event, "mw", performance.now() - start)
  return response
}

export async function maintenanceStep(pass: Pass): Promise<Response | undefined> {
  const { shownErrors } = pass.context.errorsContext
  const { matchContext, serverFunctionContext } = pass.context
  const { baseURL } = pass.context.setupContext
  const { event, url, below } = pass
  const answer = await maintenanceAnswer(event, below, baseURL)
  if (answer) pass.state.ownCacheControl = true
  if (answer instanceof Response) return answer
  if (answer) {
    shownErrors.add(answer)
    if (functionIdOf(matchContext, url.pathname) !== undefined)
      return withHeaders(
        functionReply(serverFunctionContext, event, "error", { error: answer }, 503, event.response.headers),
        corsHeaders(event.response.headers),
      )
    pass.answerErrorsAsApi = true
    throw answer
  }
  return undefined
}

export async function limitRate(pass: Pass, limit: Exclude<RouteRule["rateLimit"], false | undefined>): Promise<void> {
  pass.answerErrorsAsApi = true
  await limitByRule(
    pass.event,
    limit,
    pass.matched.matches.findLast((entry) => entry.rule.rateLimit !== undefined)?.pattern ?? pass.url.pathname,
  )
  pass.answerErrorsAsApi = false
}

export async function ruleProxy(pass: Pass, target: NonNullable<RouteRule["proxy"]>): Promise<Response> {
  const { rule, event, matched, url } = pass
  pass.answerErrorsAsApi = true
  noteProxied(event)
  return withStepHeaders(
    await proxy(event, ruleTarget(target, matched, "proxy", envTarget(matched, "proxy")), url, rule.bodyLimit),
    event,
  )
}

export async function fallbackProxy(pass: Pass, fallbackPrefix: string) {
  const { event, url, rule } = pass
  pass.answerErrorsAsApi = true
  noteProxied(event)
  return withStepHeaders(
    await proxy(event, `${fallbackPrefix}${url.pathname}${url.search}`, url, rule.bodyLimit),
    event,
  )
}
