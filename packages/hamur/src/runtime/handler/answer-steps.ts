import { BUILD_HEADER } from "../../app/app-update.ts"
import { holdAfterWork } from "../../server/after.ts"
import { mayRunHook } from "../../hooks/index.ts"
import { withPrincipal } from "../../server/authz/expose.ts"
import { answerTags, answeredByCache, withBypassStatus } from "../../server/cache.ts"
import { eventInternals, eventStage } from "../../server/event.ts"
import { hasFetchRecord } from "../../server/fetch-log.ts"
import { markProxyAnswer } from "../../server/fetch.ts"
import { SAFE_METHODS } from "../../server/origin.ts"
import { peekRequestId } from "../../server/telemetry/request-id.ts"
import { endSessions } from "../../server/session.ts"
import { isStreamBody } from "../../server/telemetry/trace.ts"
import { withoutFileLifetime } from "../../shared/file-error.ts"
import { hasNonce } from "../../shared/prerender.ts"
import { cdnCacheControl, keptBack, keptByNone, isStorable, withCdnTags, type KeptBack } from "./cdn.ts"
import { NOINDEX_VALUE } from "./document.ts"
import { withSessionsWritten, report } from "./errors.ts"
import { runsCode, functionLabelOf, routeOf } from "./match.ts"
import type { Pass } from "./dispatch.ts"
import {
  withoutBodyForHead,
  prettyJson,
  withHeaders,
  varyAccept,
  withSecurityHeaders,
  mergedVary,
  ruleHeaders,
  withSessionVary,
  warnNonceCache,
  withETag,
  timedBody,
  afterSent,
} from "./response.ts"
import { withServerTiming, endRequestSpan } from "./tracing.ts"

async function settle({ context, event, request }: Pass, response: Response): Promise<Response> {
  endSessions(event)
  response = await withSessionsWritten(context.errorsContext, response, request, event)
  if (!SAFE_METHODS.has(request.method)) response = await withPrincipal(event, response)
  response = withoutBodyForHead(request, response)
  return context.setupContext.dev ? prettyJson(response, request) : response
}

function policyHeaders({ context, state, event, url }: Pass, response: Response): Response {
  const { mcpMetadata } = context.endpoints
  const { baseURL } = context.setupContext
  const { fileCsp, cspHeader, reportingHeader } = context.delivery
  response = withSecurityHeaders(context.delivery.responseContext, response)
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
  if (!state.ownCacheControl && context.routing.runsStage("routeRules", event)) {
    const headers = ruleHeaders(state.matched.rule)
    if (state.targetRule) headers.push(...ruleHeaders(state.targetRule))
    response = withHeaders(response, mergedVary(response, headers))
  }
  if (
    context.rendering.siteOf(event)?.indexable === false &&
    /^text\/html/i.test(response.headers.get("content-type") ?? "")
  ) {
    response = withHeaders(response, [["x-robots-tag", NOINDEX_VALUE]])
  }
  return withoutFileLifetime(response, context.delivery.cdnContext.cdnCacheHeader)
}

function applyHeaders(pass: Pass, response: Response): Response {
  const { context, event, request, state, url } = pass
  state.sent = true
  state.answered = true
  const rule = state.targetRule ?? state.matched.rule
  if (state.keptByCdnAlone || answeredByCache(event) || answerTags(event) !== undefined) {
    response = cdnCacheControl(context.delivery.cdnContext, response, event, request, rule)
  }
  response = withBypassStatus(response, event)
  if (!context.setupContext.dev && runsCode(pass.below))
    response = withHeaders(response, [[BUILD_HEADER, context.build]])
  if (state.negotiated) response = withHeaders(response, [["vary", varyAccept(response.headers.get("vary"))]])
  response = policyHeaders(pass, response)
  response = withSessionVary(response, event)
  if (hasNonce(response)) warnNonceCache(context.delivery.responseContext, rule, url.pathname)
  return response
}

async function beforeResponse(
  { context, event }: Pass,
  response: Response,
  before: KeptBack | undefined,
): Promise<Response> {
  if (!mayRunHook(context.setupContext.hooks, "beforeResponse")) return response
  try {
    await context.setupContext.hooks.callHook("beforeResponse", event, response)
  } catch (error) {
    await report(context.errorsContext, error, event, "hook", { handled: false })
  }
  const { cdnContext } = context.delivery
  const why = keptBack(cdnContext, response, event, before)
  return why ? keptByNone(cdnContext, response, why) : response
}

function recordRequest({ context, event, request, url, state }: Pass, response: Response): Response {
  const { log, lifetime } = context.setupContext
  const { devFetchLog } = context.delivery
  const { matchContext, setupContext } = context
  const { requestLog } = log
  const { counted, start, trace, platform } = state
  if (
    !state.warmup &&
    requestLog?.wants(url.pathname, state.file === true) &&
    !(devFetchLog && hasFetchRecord(request))
  ) {
    requestLog.write(
      event,
      response,
      start,
      routeOf(matchContext, request),
      functionLabelOf(matchContext, url.pathname),
    )
  }
  if (setupContext.serverTiming && response.status !== 101) response = withServerTiming(response, event, start)
  counted?.end(request.method, eventStage(event).route, response.status, (performance.now() - start) / 1000)
  if (counted && lifetime === "request") event.waitUntil(counted.flush())
  if (trace?.span)
    response = endRequestSpan(context.delivery.tracingContext, trace.span, event, request, response, platform)
  const { requestIdHeader } = context.delivery.telemetry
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

function finish(pass: Pass, answer: Response): Response {
  const { context, event, request, state } = pass
  state.storable = () => isStorable(context.delivery.cdnContext, answer)
  let response = recordRequest(pass, answer)
  // Register work with the host now, but let the hook run only after handoff.
  if (state.platform.waitUntil || mayRunHook(context.setupContext.hooks, "afterResponse")) {
    const sent = response
    event.waitUntil(
      Promise.resolve()
        .then(() => context.setupContext.hooks.callHook("afterResponse", event, sent))
        .catch((error) => report(context.errorsContext, error, event, "hook", { handled: false })),
    )
  }
  if (eventInternals(event).deadline) response = timedBody(event, response)
  if (holdAfterWork(event, isStreamBody(response) && response.body !== null))
    response = afterSent(event, request, response, state.platform)
  if (state.proxied) markProxyAnswer(response)
  eventInternals(event).handedOver = true
  return response
}

export async function finishResponse(pass: Pass, response: Response): Promise<Response> {
  response = await settle(pass, response)
  response = applyHeaders(pass, response)
  const { context, event, request } = pass
  const { cdnContext, responseContext } = context.delivery
  const why = keptBack(cdnContext, response, event)
  response = why ? keptByNone(cdnContext, response, why) : withCdnTags(cdnContext, response, event, request)
  response = await withETag(responseContext, response, event, request)
  response = await beforeResponse(pass, response, why)
  return finish(pass, response)
}
