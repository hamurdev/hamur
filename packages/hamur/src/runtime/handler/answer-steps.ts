import { currentOf, requestOf } from "../../shared/request-input.ts"
import { BUILD_HEADER } from "../../app/app-update.ts"
import { holdAfterWork } from "../../server/after.ts"
import { mayRunHook } from "../../hooks/index.ts"
import { withPrincipal } from "../../server/authz/expose.ts"
import { answerTags, answeredByCache, withBypassStatus } from "../../server/cache.ts"
import { eventInternals, eventStage } from "../../server/event.ts"
import { hasFetchRecord } from "../../server/fetch-log.ts"
import { markNetworkAnswer } from "../../server/fetch.ts"
import { SAFE_METHODS } from "../../server/origin.ts"
import { callerOf, peekRequestId } from "../../server/telemetry/request-id.ts"
import { endSessions } from "../../server/session.ts"
import { isStreamBody } from "../../server/telemetry/trace.ts"
import { hasNonce } from "../../shared/prerender.ts"
import { CDN_CACHE_HEADERS } from "../../shared/shells.ts"
import { cdnCacheControl, cdnMayKeep, isStorable, sharedPastRule, withCdnTags } from "./cdn.ts"
import { NOINDEX_VALUE } from "./document.ts"
import { withSessionsWritten, report } from "./errors.ts"
import type { PlanFacts } from "./facts.ts"
import { runsCode, functionLabelOf, routeOf } from "./match.ts"
import type { PlanContext } from "./plan.ts"
import {
  withoutBodyForHead,
  prettyJson,
  withHeaders,
  varyAccept,
  withSecurityHeaders,
  mergedVary,
  ruleHeaders,
  withSessionHeaderUse,
  withNoStore,
  withETag,
  timedBody,
  afterSent,
} from "./response.ts"
import { withServerTiming, endRequestSpan } from "./tracing.ts"

const keptByNone = (response: Response, { cdnCacheHeader, cdnTagHeader }: PlanFacts) =>
  withHeaders(response, [
    ["cache-control", "private, no-store"],
    ...[
      ...new Set([
        ...CDN_CACHE_HEADERS,
        "x-accel-expires",
        ...(cdnCacheHeader ? [cdnCacheHeader.toLowerCase()] : []),
        ...(cdnTagHeader ? [cdnTagHeader] : []),
      ]),
    ].map((name): [string, false] => [name, false]),
  ])

async function settle({ context, event, input }: PlanContext, response: Response): Promise<Response> {
  endSessions(event)
  response = await withSessionsWritten(context.errorsContext, response, input, event)
  if (!SAFE_METHODS.has(input.method)) response = await withPrincipal(event, response)
  response = withoutBodyForHead(input, response)
  return context.dev ? prettyJson(response, requestOf(input)) : response
}

function policyHeaders({ context, state, event, url }: PlanContext, response: Response): Response {
  const { mcpMetadata, baseURL, fileCsp, cspHeader, reportingHeader } = context
  response = withSecurityHeaders(context.responseContext, response)
  if (mcpMetadata && response.status === 401 && !response.headers.has("www-authenticate")) {
    const challenge = mcpMetadata.challenge(event, url.pathname, baseURL)
    if (challenge) response = withHeaders(response, [["www-authenticate", challenge]])
  }
  if (
    fileCsp &&
    cspHeader &&
    state.file &&
    !response.headers.has("content-security-policy") &&
    !response.headers.has(cspHeader)
  ) {
    response = withHeaders(response, [[cspHeader, fileCsp], ...reportingHeader])
  }
  if (!state.ownCacheControl && context.runsStage("routeRules", event)) {
    const headers = ruleHeaders(state.matched.rule)
    if (state.targetRule) headers.push(...ruleHeaders(state.targetRule))
    response = withHeaders(response, mergedVary(response, headers))
  }
  if (context.siteOf(event)?.indexable === false && /^text\/html/i.test(response.headers.get("content-type") ?? "")) {
    response = withHeaders(response, [["x-robots-tag", NOINDEX_VALUE]])
  }
  return response
}

async function applyHeaders(ctx: PlanContext, response: Response): Promise<Response> {
  const { context, event, input, state, url } = ctx
  state.sent = true
  state.answered = true
  const rule = state.targetRule ?? state.matched.rule
  if (state.keptByCdnAlone || answeredByCache(event) || answerTags(event) !== undefined) {
    response = cdnCacheControl(context.cdnContext, response, event, input, rule)
  }
  response = withBypassStatus(response, event)
  if (!context.dev && runsCode(ctx.below)) response = withHeaders(response, [[BUILD_HEADER, context.build]])
  if (state.negotiated) response = withHeaders(response, [["vary", varyAccept(response.headers.get("vary"))]])
  response = policyHeaders(ctx, response)
  response = withSessionHeaderUse(response, event)
  if (hasNonce(response)) response = withNoStore(context.responseContext, response, rule, url.pathname)
  if (state.shell && !state.file) response = keptByNone(response, context)
  if (
    context.cdnTagHeader !== undefined ||
    state.noStore ||
    state.checked ||
    eventInternals(event).draft?.enabled ||
    callerOf(input)
  ) {
    if (cdnMayKeep(context.cdnContext, response, event)) {
      if (context.cdnTagHeader) response = withCdnTags(context.cdnContext, response, event, ctx.request)
    } else {
      state.keptByNone = true
      response = keptByNone(response, context)
    }
  }
  return withETag(context.responseContext, response, event, input)
}

async function beforeResponse({ context, event, state }: PlanContext, response: Response): Promise<Response> {
  if (!mayRunHook(context.hooks, "beforeResponse")) return response
  try {
    await context.hooks.callHook("beforeResponse", event, response)
  } catch (error) {
    await report(context.errorsContext, error, event, "hook", { handled: false })
  }
  // The hook can read private data or change the cache headers.
  const privateAnswer =
    state.keptByNone && !state.readNoStore
      ? sharedPastRule(context.cdnContext, response, event)
      : !cdnMayKeep(context.cdnContext, response, event)
  return privateAnswer ? keptByNone(response, context) : response
}

function recordRequest({ context, event, input, url, state }: PlanContext, response: Response): Response {
  const { log, devFetchLog, matchContext, setupContext, lifetime } = context
  const { requestLog } = log
  const { counted, start, trace, platform } = state
  if (
    !state.warmup &&
    requestLog?.wants(url.pathname, state.file === true) &&
    !(devFetchLog && hasFetchRecord(currentOf(input)))
  ) {
    requestLog.write(event, response, start, routeOf(matchContext, input), functionLabelOf(matchContext, url.pathname))
  }
  if (setupContext.serverTiming && response.status !== 101) response = withServerTiming(response, event, start)
  counted?.end(input.method, eventStage(event).route, response.status, (performance.now() - start) / 1000)
  if (counted && lifetime === "request") event.waitUntil(counted.flush())
  if (trace?.span) response = endRequestSpan(context.tracingContext, trace.span, event, input, response, platform)
  const { requestIdHeader } = context.telemetry
  const id = peekRequestId(event)
  if (id !== undefined && response.status !== 101 && !response.headers.has(requestIdHeader)) {
    response = withHeaders(response, [[requestIdHeader, id]])
  }
  if (lifetime === "request" && log.dirty) {
    log.dirty = false
    event.waitUntil(log.logger.flush())
  }
  return response
}

function finish(ctx: PlanContext, answer: Response): Response {
  const { context, event, input, state } = ctx
  state.storable = () => isStorable(context.cdnContext, answer)
  let response = recordRequest(ctx, answer)
  // Register work with the host now, but let the hook run only after handoff.
  if (state.platform.waitUntil || mayRunHook(context.hooks, "afterResponse")) {
    const sent = response
    event.waitUntil(
      Promise.resolve()
        .then(() => context.hooks.callHook("afterResponse", event, sent))
        .catch((error) => report(context.errorsContext, error, event, "hook", { handled: false })),
    )
  }
  if (eventInternals(event).deadline) response = timedBody(event, response)
  if (holdAfterWork(event, isStreamBody(response) && response.body !== null))
    response = afterSent(event, input, response, state.platform)
  if (state.proxied) markNetworkAnswer(response)
  eventInternals(event).handedOver = true
  return response
}

export async function finishResponse(ctx: PlanContext, response: Response): Promise<Response> {
  response = await settle(ctx, response)
  response = await applyHeaders(ctx, response)
  response = await beforeResponse(ctx, response)
  return finish(ctx, response)
}
