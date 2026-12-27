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
import { cdnCacheControl, cdnMayKeep, isStorable, privateReplacement, sharedPastRule, withCdnTags } from "./cdn.ts"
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
  withSessionHeaderUse,
  withNoStore,
  withETag,
  timedBody,
  afterSent,
} from "./response.ts"
import { withServerTiming, endRequestSpan } from "./tracing.ts"

const CACHE_TAG_HEADERS = ["cache-tag", "netlify-cache-tag", "vercel-cache-tag", "surrogate-key"]

function keptByNone(response: Response, { context }: Pass, extraTags: string[] = []): Response {
  const { cdnCacheHeader, cdnTagHeader } = context.delivery.cdnContext
  const remove = new Set([...CDN_CACHE_HEADERS, "x-accel-expires", ...extraTags])
  if (cdnCacheHeader) remove.add(cdnCacheHeader.toLowerCase())
  if (cdnTagHeader) remove.add(cdnTagHeader)
  return withHeaders(response, [
    ["cache-control", "private, no-store"],
    ...Array.from(remove, (name): [string, false] => [name, false]),
  ])
}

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
  return response
}

async function applyHeaders(pass: Pass, response: Response): Promise<Response> {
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
  response = withSessionHeaderUse(response, event)
  if (hasNonce(response)) response = withNoStore(context.delivery.responseContext, response, rule, url.pathname)
  const replacement = privateReplacement(event, response)
  if (state.shell && !state.file) response = keptByNone(response, pass)
  if (
    context.delivery.cdnContext.cdnTagHeader !== undefined ||
    replacement ||
    state.noStore ||
    state.checked ||
    eventInternals(event).draft?.enabled ||
    callerOf(request)
  ) {
    if (cdnMayKeep(context.delivery.cdnContext, response, event)) {
      if (context.delivery.cdnContext.cdnTagHeader)
        response = withCdnTags(context.delivery.cdnContext, response, event, request)
    } else {
      state.keptByNone = true
      response = keptByNone(response, pass, replacement ? CACHE_TAG_HEADERS : [])
    }
  }
  return withETag(context.delivery.responseContext, response, event, request)
}

async function beforeResponse(pass: Pass, response: Response): Promise<Response> {
  const { context, event, state } = pass
  if (!mayRunHook(context.setupContext.hooks, "beforeResponse")) return response
  const wasPrivateReplacement = privateReplacement(event, response)
  try {
    await context.setupContext.hooks.callHook("beforeResponse", event, response)
  } catch (error) {
    await report(context.errorsContext, error, event, "hook", { handled: false })
  }
  // The hook can read private data or change the cache headers.
  if (wasPrivateReplacement || privateReplacement(event, response)) return keptByNone(response, pass, CACHE_TAG_HEADERS)
  const privateAnswer =
    state.keptByNone && !state.readNoStore
      ? sharedPastRule(context.delivery.cdnContext, response, event)
      : !cdnMayKeep(context.delivery.cdnContext, response, event)
  return privateAnswer ? keptByNone(response, pass) : response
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
  if (state.proxied) markNetworkAnswer(response)
  eventInternals(event).handedOver = true
  return response
}

export async function finishResponse(pass: Pass, response: Response): Promise<Response> {
  response = await settle(pass, response)
  response = await applyHeaders(pass, response)
  response = await beforeResponse(pass, response)
  return finish(pass, response)
}
