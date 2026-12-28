import { createError, isHamurError, type HamurError } from "../../app/error.ts"
import { MAX_REWRITES } from "../../app/redirect.ts"
import { declaresMore, requestBody, tooLarge } from "../../server/body.ts"
import { discard, requestSignal } from "../../server/deadline.ts"
import type { HamurEvent } from "../../server/event.ts"
import { callerChain } from "../../server/telemetry/request-id.ts"
import { isStreamBody, markStreamBody } from "../../server/telemetry/trace.ts"
import { ownRequestURL } from "../../server/utils.ts"
import { abortable } from "../../shared/fetch.ts"
import { cleanTarget, SCHEME } from "../../shared/link-scheme.ts"
import { ruleTarget } from "../../shared/route-rules.ts"
import type { Pass } from "./dispatch.ts"
import { requestState } from "./request-state.ts"
import { withStepHeaders } from "./response.ts"
import { envTarget } from "./steps.ts"

const HOP_BY_HOP = [
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]

/** README glossary: the fixed hop-by-hop names and those the message's own `Connection` lists, plus `extra`. */
function withoutHopByHop(source: Headers, extra: string[]): Headers {
  const headers = new Headers(source)
  const listed = (source.get("connection") ?? "")
    .split(",")
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean)
  for (const name of [...HOP_BY_HOP, ...listed, ...extra]) headers.delete(name)
  return headers
}

function usedBasicAuth(event: HamurEvent): boolean {
  const credential = event.request.headers.get("authorization")
  return (
    credential !== null &&
    callerChain(event).some((caller) => requestState(caller).basicAuthCredentials?.has(credential))
  )
}

/** The body goes upstream under a `bodyLimit` rule's limit (`server.maxBodySize` limits reads, not a forwarded body) and the call under the deadline. */
function proxyRequest(event: HamurEvent, target: URL, limit = Infinity): Request {
  const { request } = event
  const headers = withoutHopByHop(request.headers, ["host", "accept-encoding"])
  const hasBody = request.method !== "GET" && request.method !== "HEAD" && request.body !== null
  if (hasBody && declaresMore(event, limit)) throw tooLarge()
  return new Request(target, {
    method: request.method,
    headers,
    redirect: "manual",
    signal: requestSignal(event),
    ...(hasBody ? { body: requestBody(event, limit), duplex: "half" } : {}),
  } as RequestInit)
}

function proxyAnswer(upstream: Response, omit: string[] = []): Response {
  const headers = withoutHopByHop(upstream.headers, omit)
  const answer = new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers })
  return isStreamBody(upstream) ? markStreamBody(answer) : answer
}

async function upstreamProxy({ event, rule }: Pass, target: URL): Promise<Response> {
  let upstream: Response
  try {
    const request = proxyRequest(event, target, rule.bodyLimit)
    if (usedBasicAuth(event)) request.headers.delete("authorization")
    upstream = await globalThis.fetch(request)
  } catch (error) {
    // bun rejects with the body's own error, node's fetch with it as the cause
    const cause = isHamurError(error)
      ? error
      : isHamurError((error as { cause?: unknown } | null)?.cause)
        ? (error as { cause: HamurError }).cause
        : undefined
    if (cause) throw cause
    const signal = requestSignal(event)
    if (signal.aborted) throw signal.reason
    throw createError({ status: 502, cause: error })
  }
  // fetch already decoded the body, so the upstream encoding and length no longer describe it
  return proxyAnswer(upstream, ["content-encoding", "content-length"])
}

async function localProxy({ context, event, rule, state }: Pass, target: URL): Promise<Response> {
  const paths = callerChain(event)
    .filter((caller) => requestState(caller).proxied)
    .reverse()
    .map(({ url }) => url.pathname + url.search)
  const path = target.pathname + target.search
  if (paths.includes(path) || paths.length > MAX_REWRITES)
    throw createError({
      status: 508,
      statusText: "Loop Detected",
      message: `Proxy loop: ${[...paths, path].join(" → ")}`,
    })

  const request = proxyRequest(event, target, rule.bodyLimit)
  const { signal } = request
  signal.throwIfAborted()
  const pending = context.serveProxy(request, event, state.platform)
  try {
    return proxyAnswer(await abortable(pending, signal))
  } catch (error) {
    if (signal.aborted) void pending.then(discard, () => {})
    throw error
  }
}

function targetFor({ matched, url }: Pass, written: string, base?: URL): URL {
  const filled = ruleTarget(written, matched, "proxy")
  const target = new URL(filled, base)
  if (target.origin !== (base ?? new URL(written)).origin) throw createError({ status: 400 })
  if (!filled.includes("?")) target.search = url.search
  return target
}

export async function ruleProxy(pass: Pass): Promise<Response> {
  const { event, matched, rule, url } = pass
  pass.errorFormat = "api"
  pass.state.proxied = true
  const configured = cleanTarget(envTarget(matched, "proxy")(rule.proxy!))
  const written = /^[\\/]{2}/.test(configured) ? url.protocol + configured : configured
  const answer = SCHEME.test(written)
    ? await upstreamProxy(pass, targetFor(pass, written))
    : await localProxy(pass, targetFor(pass, written, ownRequestURL(event)))
  return withStepHeaders(answer, event)
}

export async function fallbackProxy(pass: Pass): Promise<Response> {
  const { context, event, url } = pass
  pass.errorFormat = "api"
  pass.state.proxied = true
  const target = new URL(`${context.routing.fallbackPrefix}${url.pathname}${url.search}`)
  return withStepHeaders(await upstreamProxy(pass, target), event)
}
