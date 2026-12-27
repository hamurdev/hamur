import {
  cacheTagsOf,
  collectCacheTags,
  isPrerender,
  markPrerender,
  markNotFound,
  isMarkedNotFound,
  markFullPayload,
  isFullPayload,
} from "../shared/prerender.ts"
import { callerOf, linkRequest } from "./telemetry/request-id.ts"
import { linkTrace, startTrace, type Tracer } from "./telemetry/trace.ts"
import { clientOf, linkTenant } from "./tenant-source.ts"
import { expect, test } from "bun:test"
import { defineHandler } from "../runtime/function.ts"
import { createAppHandler } from "../runtime/handler.ts"
import { bunServe } from "../presets/bun-sockets.ts"
import { after } from "./after.ts"
import { createEvent, eventInternals, isEvent, type HamurEvent } from "./event.ts"
import type { LazyServerRoute } from "./routes.ts"
import { getRequestIP } from "./utils.ts"

const request = (path = "/a?x=1", headers: Record<string, string> = {}) =>
  new Request(`http://localhost${path}`, { headers })

const app = (
  handler: (event: HamurEvent) => unknown,
  options: Partial<Parameters<typeof createAppHandler>[0]> & { raw?: boolean } = {},
) => {
  const { raw = false, ...rest } = options
  const fn = defineHandler({ raw, handler: (_: unknown, { event }: { event: HamurEvent }) => handler(event) } as never)
  const route: LazyServerRoute = {
    name: "plain",
    path: "/plain",
    method: "GET",
    fn: { id: "0123456789abcdef", name: "plain", file: "server/plain.ts", export: "plain", raw },
    handler: async () => ({ default: fn }),
  }
  return createAppHandler({
    routes: [],
    serverRoutes: [route],
    adapter: { render: async () => ({ body: "" }) },
    rootId: "r",
    server: { logLevel: "silent" },
    ...rest,
  })
}

test("URL and response headers are stable within an event and isolated across events", () => {
  const asked = request()
  const first = createEvent(asked)
  const other = createEvent(asked)
  first.response.headers.set("x-first", "yes")
  first.url.search = "?first"
  expect(first.response.headers.get("x-first")).toBe("yes")
  expect(first.url.search).toBe("?first")
  expect(other.url.href).toBe(asked.url)
  expect(other.response.headers.has("x-first")).toBe(false)
})

for (const raw of [false, true])
  test(`a GET with raw set to ${raw} answers JSON independently on each call`, async () => {
    const handler = app(() => ({ ok: true }), { raw })
    const first = await handler.fetch(request("/plain"))
    first.headers.set("x-first", "yes")
    const response = await handler.fetch(request("/plain"))
    expect(response.headers.has("x-first")).toBe(false)
    expect(response.headers.get("content-type")).toStartWith("application/json")
    expect(await response.json()).toEqual({ ok: true })
  })

test("a field is the same at every read, and takes an assigned value before and after its first read", () => {
  const event = createEvent(request())
  for (const key of ["url", "params", "context", "response", "waitUntil"] as const) {
    expect(event[key]).toBe(event[key] as never)
    expect(key in event).toBe(true)
  }
  const other = createEvent(request())
  const url = new URL("http://localhost/b")
  const headers = new Headers({ "x-a": "1" })
  for (const target of [event, other]) {
    target.url = url
    target.params = { id: "1" }
    target.context = { user: "ada" }
    target.response.headers = headers
    expect([target.url, target.params, target.context, target.response.headers]).toEqual([
      url,
      { id: "1" },
      { user: "ada" },
      headers,
    ])
  }
})

test("event.response keeps its headers when the assigned object has none, and takes those it has", () => {
  const event = createEvent(request())
  const { headers } = event.response
  event.response = { ...event.response, status: 202 }
  expect([event.response.status, event.response.headers === headers]).toEqual([202, true])
  const own = new Headers()
  event.response = { status: 200, headers: own }
  expect(event.response.headers).toBe(own)
})

test("destructured fields work: waitUntil keeps its event", async () => {
  const kept: Promise<unknown>[] = []
  const { waitUntil, url } = createEvent(request(), { waitUntil: (promise) => void kept.push(promise) })
  waitUntil(Promise.resolve("done"))
  expect(url.pathname).toBe("/a")
  expect(await Promise.all(kept)).toEqual(["done"])
})

test("event.url is the URL of the first request when event.request was replaced before the first read", () => {
  const event = createEvent(request())
  event.request = request("/other")
  expect(event.url.href).toBe("http://localhost/a?x=1")
})

test("event.url is the target's after a rewrite, read before it or not", async () => {
  const seen: string[] = []
  const handler = app((event) => (seen.push(event.url.pathname), { ok: true }), {
    routeRules: { "/old": { rewrite: "/plain" } },
  })
  await handler.fetch(request("/old"))
  handler.hooks.hook("request", (event) => void seen.push(event.url.pathname))
  await handler.fetch(request("/old"))
  expect(seen).toEqual(["/plain", "/old", "/plain"])
})

test("a rewritten handler sees the target request and the platform keeps the original", async () => {
  const original = request("/old")
  const handler = app(
    (event) => ({
      url: event.request.url,
      same: event.request === original,
      native: eventInternals(event).native === original,
      own: Object.hasOwn(event, "request"),
    }),
    { routeRules: { "/old": { rewrite: "/plain" } } },
  )
  const response = await handler.fetch(original)
  expect(await response.json()).toEqual({ url: "http://localhost/plain", same: false, native: true, own: false })
})

test("a request hook can replace the request seen by the handler", async () => {
  const original = request("/plain")
  const replacement = request("/other")
  const handler = app((event) => ({
    replaced: event.request === replacement,
    native: eventInternals(event).native === original,
    path: event.url.pathname,
  }))
  handler.hooks.hook("request", (event) => {
    event.request = replacement
  })
  const response = await handler.fetch(original)
  expect(await response.json()).toEqual({ replaced: true, native: true, path: "/plain" })
})

test("event.context has htmlLimitedBot at its first read, by the user-agent of the first request", async () => {
  const seen: unknown[] = []
  const handler = app((event) => (seen.push(event.context.htmlLimitedBot), { ok: true }), { htmlLimitedBots: /slurp/ })
  await handler.fetch(request("/plain", { "user-agent": "slurp" }))
  await handler.fetch(request("/plain", { "user-agent": "other" }))
  expect(seen).toEqual([true, undefined])
})

test("getRequestIP inside after() gives the client's address", async () => {
  let done!: (address: string | undefined) => void
  const address = new Promise<string | undefined>((resolve) => (done = resolve))
  const handler = app((event) => (after(event, () => done(getRequestIP(event))), { ok: true }))
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", ...bunServe(handler, { maxPayloadLength: 1024 }) })
  try {
    await (await fetch(new URL("/plain", server.url))).text()
    expect(await address).toBe("127.0.0.1")
  } finally {
    await server.stop(true)
  }
})

test("the own keys of an event are method and runtime", () => {
  const event = createEvent(request())
  void [event.url, event.params, event.context, event.response, event.waitUntil]
  expect(Object.keys(event)).toEqual(["method", "runtime"])
})

test("a plain object is an event with the default internals once they are asked for", () => {
  const headers = new Headers({ "x-a": "1" })
  const event = { request: request(), response: { status: 200, headers } } as unknown as HamurEvent
  expect(isEvent(event)).toBe(false)
  expect(eventInternals(event)).toMatchObject({ settings: { trustProxy: false }, maxBodySize: 1048576, answer: {} })
  expect(eventInternals(event)).toBe(eventInternals(event))
  expect([isEvent(event), isEvent(createEvent(request()))]).toEqual([true, true])
  expect(event.response.headers).toBe(headers)
})

test("the prototype gives the native request and accepts a replacement", () => {
  const first = request()
  const event = createEvent(first)
  expect("request" in event).toBe(true)
  expect(Object.hasOwn(event, "request")).toBe(false)
  expect(event.request).toBe(first)
  expect({ ...event }).not.toHaveProperty("request")
  const other = request("/other")
  event.request = other
  expect(event.request).toBe(other)
  expect(eventInternals(event).native).toBe(first)
  expect(Object.hasOwn(event, "request")).toBe(false)
  expect({ ...event }).not.toHaveProperty("request")
  const copy = { ...event, request: first }
  expect(eventInternals(copy).native).toBe(first)
})

test("marks belong to one request, never its clone or replacement", () => {
  const first = request("/first")
  const event = createEvent(first)
  const tracer = { options: { sample: 0 } } as Tracer
  const marks = (value: Request) => [
    callerOf(value),
    clientOf(value),
    startTrace(tracer, value).traceId,
    isPrerender(value),
    isMarkedNotFound(value),
    isFullPayload(value),
    cacheTagsOf(value),
  ]
  const empty = [undefined, undefined, undefined, false, false, false, undefined]
  expect(marks(event.request)).toEqual(empty)
  expect(event.request).toBe(first)
  const caller = createEvent(request())
  linkRequest(first, caller)
  linkTenant(first, caller)
  linkTrace(first, { sampled: false, traceId: "parent" })
  markPrerender(first)
  markNotFound(first)
  markFullPayload(first)
  collectCacheTags(first).push("a")
  expect(marks(event.request)).toEqual([caller, caller, "parent", true, true, true, ["a"]])
  expect(marks(first.clone())).toEqual(empty)
  event.request = request("/other")
  expect(marks(event.request)).toEqual(empty)
  expect(eventInternals(event).native).toBe(first)
})

test("detached waitUntil retains the event as the platform callback receiver", async () => {
  const seen: unknown[] = []
  const event = createEvent(request(), {
    waitUntil(promise) {
      seen.push(this, promise)
    },
  })
  const { waitUntil } = event
  waitUntil(Promise.resolve())
  expect(seen[0]).toBe(event)
  expect(seen[1]).toBeInstanceOf(Promise)
  await seen[1]
})
