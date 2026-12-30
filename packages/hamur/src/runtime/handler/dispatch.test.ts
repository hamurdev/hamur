import { runInNewContext } from "node:vm"
import { inSpan, type TraceState, type ReadonlySpan } from "../../server/telemetry/trace.ts"
import { afterEach, describe, expect, test } from "bun:test"
import { AsyncLocalStorage } from "node:async_hooks"
import { useEvent, type RequestStore } from "../../server/context.ts"
import { $fetch, createFetch } from "../../server/fetch.ts"
import { rawRoutes } from "../../../../../tests/utils/route.ts"
import { rewrite } from "../../app/redirect.ts"
import { setParamMatchers } from "../../app/params.ts"
import type { LazyRoute } from "../../app/routes.ts"
import { defineMiddleware } from "../../app/server-function.ts"
import {
  defaultPipeline,
  middleware,
  notFound,
  pages,
  pipeline,
  routeRules,
  serverRoutes,
  staticFiles,
  type Stage,
} from "../../pipeline/index.ts"
import { type PipelineFetch } from "../../pipeline/stages.ts"
import { after, onDispose } from "../../server/after.ts"
import { assertBodySize, readBody } from "../../server/body.ts"
import { eventInternals, type HamurEvent } from "../../server/event.ts"
import { eventHandler } from "../../server/handler.ts"
import { setCookie } from "../../server/cookie.ts"
import { setHeader } from "../../server/utils.ts"
import { getRequestId } from "../../server/telemetry/request-id.ts"
import { defineHandler, type HandlerContext } from "../function.ts"
import { fromNodeHandler } from "../../server/node-handler.ts"
import type { HamurServer } from "../../server/plugin.ts"
import { getRouteRules } from "../../server/route-rules.ts"
import { setReroute } from "../../shared/reroute.ts"
import type { ServerDefinition } from "../server-root.ts"
import { createAppHandler } from "../handler.ts"
import type { AppHandlerOptions } from "./options.ts"
import { markPrerender } from "../../shared/prerender.ts"
import { throughPlatform, type AnswerStep, type BeforeStep, type AroundStep } from "./platform-steps.ts"
import { requestState } from "./request-state.ts"

function opening(seen: string[], name: string, work: BeforeStep["run"]): BeforeStep {
  return {
    name,
    kind: "before",
    run(ctx) {
      seen.push(name)
      return work(ctx)
    },
  }
}

test("revalidation refuses an unauthorized request before checking its origin", async () => {
  for (const fetch of [defaultPipeline, pipeline(serverRoutes()), pipeline(middleware(), serverRoutes())]) {
    const app = createAppHandler({
      ...OPTIONS(),
      ...root({ fetch }),
      server: { revalidate: { token: crypto.randomUUID(), path: "/refresh" } },
    })
    const init = {
      method: "POST",
      headers: { origin: "https://other.invalid", "content-type": "text/plain", cookie: "a=b" },
    }
    const refused = await app.fetch(get("/refresh", init))
    expect(refused.status).toBe(401)
    expect(await refused.json()).toEqual({ error: "Unauthorized" })
    expect((await app.fetch(get("/api/item", init))).status).toBe(403)
  }
})

test("a platform response stops later steps and the app", async () => {
  const seen: string[] = []
  const answer = throughPlatform(
    {
      open: [
        opening(seen, "a", () => undefined),
        opening(seen, "b", () => new Response("b")),
        opening(seen, "c", () => new Response("c")),
      ],
    },
    () => new Response("tail"),
  )
  expect(await (await answer(get("/"))).text()).toBe("b")
  expect(seen).toEqual(["a", "b"])
})

test("only the continuation reaches the app, after each open step settles", async () => {
  const seen: string[] = []
  const gate = Promise.withResolvers<undefined>()
  const answer = throughPlatform(
    { open: [opening(seen, "a", () => gate.promise), opening(seen, "b", () => undefined)] },
    () => {
      seen.push("app")
      return new Response("tail")
    },
  )
  const pending = answer(get("/"))
  expect(seen).toEqual(["a"])
  gate.resolve(undefined)
  expect(await (await pending).text()).toBe("tail")
  expect(seen).toEqual(["a", "b", "app"])
})

test("an around step may end the stage or wrap later steps and the app once", async () => {
  const seen: string[] = []
  const wrap: AroundStep = {
    name: "wrap",
    kind: "around",
    run: async (ctx, next) => {
      if (ctx.request.method === "POST") return new Response("end")
      seen.push("wrap in")
      const inner = await next()
      seen.push("wrap out")
      return new Response("wrapped " + (await inner?.text()))
    },
  }
  const answer = throughPlatform(
    { open: [opening(seen, "a", () => undefined), wrap, opening(seen, "b", async () => undefined)] },
    () => {
      seen.push("app")
      return new Response("tail")
    },
  )
  expect(await (await answer(get("/", { method: "POST" }))).text()).toBe("end")
  expect(await (await answer(get("/"))).text()).toBe("wrapped tail")
  expect(seen).toEqual(["a", "a", "wrap in", "b", "app", "wrap out"])
})

test("a wrapper catches throws and rejections exactly once and leaves success alone", async () => {
  const caught: unknown[] = []
  const answer = throughPlatform(
    {
      open: [
        {
          name: "wrap",
          kind: "around",
          run: async (_, next) => {
            try {
              return await next()
            } catch (error) {
              caught.push(error)
              return new Response("caught")
            }
          },
        },
        {
          name: "work",
          kind: "before",
          run: ({ request }) => {
            const path = new URL(request.url).pathname
            if (path === "/sync") throw new Error("sync")
            if (path === "/async") return Promise.reject(new Error("async"))
            return undefined
          },
        },
      ],
    },
    () => new Response("ok"),
  )
  for (const path of ["/sync", "/async", "/ok"])
    expect(await (await answer(get(path))).text()).toBe(path === "/ok" ? "ok" : "caught")
  expect(caught).toEqual([new Error("sync"), new Error("async")])
})

test("finish steps see each preceding response in order and can keep it unchanged", async () => {
  const seen: string[] = []
  const header = (name: string): AnswerStep => ({
    name,
    run: (_, response) => {
      seen.push(name)
      const headers = new Headers(response.headers)
      headers.append("x-steps", name)
      const next = new Response(response.body, { status: response.status, headers })
      return name === "b" ? Promise.resolve(next) : next
    },
  })
  const given = new Response("body")
  const answer = throughPlatform({ finish: ["a", "b", "c"].map(header) }, () => given)
  const response = await answer(get("/"))
  expect(response.headers.get("x-steps")).toBe("a, b, c")
  expect(seen).toEqual(["a", "b", "c"])
  expect(await response.text()).toBe("body")
  const same: AnswerStep = { name: "same", run: (_, value) => value }
  expect(await throughPlatform({ finish: [same, same] }, () => response)(get("/"))).toBe(response)
})

const page = (name: string, path: string): LazyRoute => ({
  name,
  path,
  children: [],
  component: async () => ({ default: name }),
})

const OPTIONS = (): AppHandlerOptions => ({
  routes: [page("about", "/about"), page("docs", "/docs/**:path")],
  adapter: { render: async (ctx) => ({ body: `<p>${ctx.route.name}</p>` }) },
  rootId: "app",
  buildId: "build",
  serverRoutes: rawRoutes([
    {
      name: "item",
      path: "/api/item",
      method: "GET",
      handler: async () => ({ default: eventHandler(() => ({ item: 1 })) }),
    },
  ]),
  writeLine: () => {},
})

const withPlugin = (plugin: (server: HamurServer) => unknown): Partial<AppHandlerOptions> => ({
  serverRoot: [{ door: "server/index.ts", server: { plugins: [async (server) => void (await plugin(server))] } }],
})

const get = (path: string, init?: RequestInit) => new Request(`http://localhost${path}`, init)

function served(options: Partial<AppHandlerOptions> = {}) {
  return createAppHandler({ ...OPTIONS(), ...options })
}
describe("dispatch", () => {
  test("an app fetch may try another stage when a rewrite answers 404", async () => {
    const fetch: PipelineFetch = async (request, ctx) => {
      const miss = async () => new Response(null, { status: 404 })
      const first = await routeRules()(request, ctx, miss)
      if (first.status !== 404) return first
      return serverRoutes()(request, ctx, miss)
    }
    const app = served({ ...root({ fetch }), routeRules: { "/api/item": { rewrite: "/missing" } } })
    const answer = await app.fetch(get("/api/item"))
    expect(answer.status).toBe(200)
    expect(await answer.json()).toEqual({ item: 1 })
  })

  test("rewrites, nested calls and error pages keep their headers separate", async () => {
    const { fetch } = served({
      routeRules: {
        "/from": { rewrite: "/middle", headers: { "x-from": "1" } },
        "/middle": { rewrite: "/end" },
      },
      serverRoutes: rawRoutes([
        {
          name: "item",
          path: "/end",
          handler: async () => ({
            default: eventHandler(async (event) => {
              if (event.url.search) return { direct: true }
              const inner = await createFetch({ local: () => fetch, event })("/inner")
              return { inner }
            }),
          }),
        },
        {
          name: "inner",
          path: "/inner",
          handler: async () => ({
            default: eventHandler((event) => {
              requestState(event).negotiated = true
              return { ok: true }
            }),
          }),
        },
      ]),
    })
    const [rewritten, error, direct] = await Promise.all([
      fetch(get("/from")),
      fetch(get("/missing", { headers: { accept: "text/html" } })),
      fetch(get("/end?direct")),
    ])
    expect(await rewritten.json()).toEqual({ inner: { ok: true } })
    expect(rewritten.headers.get("x-from")).toBe("1")
    expect(rewritten.headers.has("vary")).toBe(false)
    expect(error.status).toBe(404)
    expect(error.headers.get("content-type")).toContain("text/html")
    expect(await direct.json()).toEqual({ direct: true })
    expect(direct.headers.has("x-from")).toBe(false)
    expect(direct.headers.has("vary")).toBe(false)
    for (const answer of [rewritten, error, direct])
      expect(answer.headers.get("x-content-type-options")).toBe("nosniff")
  })

  test("routes, pages, catch-alls and misses reach their own answers", async () => {
    const app = served()
    const post = await app.fetch(get("/api/item", { method: "POST" }))
    expect([post.status, post.headers.get("allow")]).toEqual([405, "GET, HEAD"])
    for (const [path, name] of [
      ["/about", "about"],
      ["/docs/a", "docs"],
    ] as const)
      expect(await (await app.fetch(get(path))).text()).toContain("<p>" + name + "</p>")
    expect((await app.fetch(get("/nope"))).status).toBe(404)
  })

  test("rewrites and generation keep their entry gates and renderPage bypasses endpoints", async () => {
    const app = served({
      routeRules: {
        "/start": { rewrite: "/api/item" },
        "/api/**": { cors: true, rateLimit: { limit: 100, window: 60 } },
      },
      openapi: { path: "/docs/openapi.json", serve: async () => new Response("{}") },
    })
    const ask = () => get("/api/item", { headers: { origin: "https://example.org" } })
    for (const request of [ask(), get("/start"), markPrerender(ask())]) {
      const response = await app.fetch(request)
      expect(await response.json()).toEqual({ item: 1 })
      expect(response.headers.has("access-control-allow-origin")).toBe(new URL(request.url).pathname !== "/start")
    }
    expect((await app.renderPage(ask())).status).toBe(404)
    expect(await (await app.fetch(get("/docs/openapi.json"))).text()).toBe("{}")
    expect(await (await app.fetch(get("/about"))).text()).toContain("<p>about</p>")
  })

  test("reordered stages, custom stages and a hand-written fetch preserve fallthrough", async () => {
    const own: Stage = (_request, _ctx, next) => next()
    for (const fetch of [
      pipeline(pages(), serverRoutes()),
      pipeline(own, serverRoutes(), pages(), notFound()),
      ((request, ctx) => defaultPipeline(request, ctx)) satisfies PipelineFetch,
    ]) {
      const app = served(root({ fetch }))
      expect(await (await app.fetch(get("/api/item"))).json()).toEqual({ item: 1 })
      expect(await (await app.fetch(get("/about"))).text()).toContain("<p>about</p>")
      expect((await app.fetch(get("/nope"))).status).toBe(404)
    }
  })

  test("a dynamic page keeps its method, path and rewrite target separate on repeated requests", async () => {
    const app = createAppHandler({ ...OPTIONS(), routeRules: { "/start": { rewrite: "/docs/a" } } })
    for (const path of ["/docs/a", "/docs/b", "/start"]) {
      const response = await app.fetch(get(path))
      expect(response.status).toBe(200)
      expect(await response.text()).toContain("<p>docs</p>")
      expect((await app.fetch(get(path, { method: "HEAD" }))).body).toBeNull()
    }
    for (const method of ["PURGE", "ANYTHING"]) {
      const response = await app.fetch(get("/unknown", { method }))
      expect(response.status).toBe(404)
    }
  })

  test("a method rule also applies to its preflight and access follows the actual path", async () => {
    const app = served({
      routeRules: {
        "/api/**": { rateLimit: { limit: 100, window: 60 } },
        "/docs/secret": { basicAuth: { username: "a", password: "b" } },
        "PUT /about": { cors: true },
      },
    })
    const send = (method: string, path = "/about") =>
      app.fetch(get(path, { method, headers: { origin: "http://localhost", "access-control-request-method": "PUT" } }))
    for (const method of ["GET", "PUT", "PURGE", "OPTIONS"])
      expect((await send(method)).headers.has("access-control-allow-origin")).toBe(["PUT", "OPTIONS"].includes(method))
    expect((await send("OPTIONS", "/api/item")).headers.has("access-control-allow-origin")).toBe(false)
    for (const [path, status] of [
      ["/api/item", 200],
      ["/docs/a", 200],
      ["/docs/secret", 401],
      ["/nope", 404],
    ] as const)
      expect((await send("GET", path)).status).toBe(status)
  })
  test("an unlisted file is guarded even under its page alias", async () => {
    const app = served({
      routeRules: { "/about.html": { basicAuth: { username: "a", password: "b" } } },
      files: {
        read: async (path) => (path === "about.html" ? { open: () => "file", size: 4, mtimeMs: 0 } : undefined),
      },
    })
    expect((await app.fetch(get("/about"))).status).toBe(401)
  })
  test("has the file step and the access rules of other paths only where the build's table has a file, and looks nothing up elsewhere", async () => {
    const read: string[] = []
    const { fetch } = served({
      routeRules: { "/about.html": { basicAuth: { username: "a", password: "b" } } },
      files: { table: { "about.html": {} }, read: async (path) => void read.push(path) },
    })
    await (await fetch(get("/api/item"))).text()
    await (await fetch(get("/docs/a"))).text()
    expect(read).toEqual([])
    await (await fetch(get("/about", { headers: { authorization: `Basic ${btoa("a:b")}` } }))).text()
    expect(read).not.toEqual([])
    read.length = 0
    await (await fetch(get("/%61bout"))).text()
    expect(read).not.toEqual([])
  })

  test("looks no file up where none is listed, also under a param matcher and the app's own fetch", async () => {
    const read: string[] = []
    const files = { table: { "hello.txt": {} }, read: async (path: string) => void read.push(path) }
    setParamMatchers({ known: { file: "app/params/known.ts", match: () => true } })
    try {
      const matched = served({ files, routes: [{ ...page("item", "/items/:id"), matchers: { id: "known" } }] })

      await (await matched.fetch(get("/items/1"))).text()
      expect(read).toEqual([])
      await (await matched.fetch(get("/hello.txt"))).text()
      expect(read).not.toEqual([])
      read.length = 0
    } finally {
      setParamMatchers({})
    }
    const { fetch } = served({
      files,
      ...root({ fetch: pipeline(staticFiles(), serverRoutes(), notFound()) }),
    })
    expect(await (await fetch(get("/api/item"))).json()).toEqual({ item: 1 })
    expect(read).toEqual([])
  })

  test("the assets binding gets first refusal even for a handler route", async () => {
    const app = served({ assetsBinding: true })
    const response = await app.fetch(get("/api/item"), { env: { ASSETS: { fetch: async () => new Response("file") } } })
    expect(await response.text()).toBe("file")
  })
  test("a binding miss falls through while the discarded body is still cancelling", async () => {
    const app = served({ assetsBinding: true })
    const gate = Promise.withResolvers<void>()
    let cancelled = false
    const body = new ReadableStream<Uint8Array>({
      cancel() {
        cancelled = true
        return gate.promise
      },
    })
    const ASSETS = { fetch: async () => new Response(body, { status: 404 }) }
    try {
      const response = await app.fetch(get("/api/item"), { env: { ASSETS } })
      expect(cancelled).toBe(true)
      expect(await response.json()).toEqual({ item: 1 })
    } finally {
      gate.resolve()
    }
  })
  test("a discarded file's cancellation error cannot replace the access refusal", async () => {
    const app = served({
      assetsBinding: true,
      routeRules: { "/about.html": { basicAuth: { username: "a", password: "b" } } },
    })
    let cancelled = false
    const body = new ReadableStream<Uint8Array>({
      cancel() {
        cancelled = true
        throw new Error("cancel failed")
      },
    })
    const ASSETS = { fetch: async () => new Response(body) }
    const response = await app.fetch(get("/about"), { env: { ASSETS } })
    expect(cancelled).toBe(true)
    expect(response.status).toBe(401)
  })
  test("only matching request middleware runs, once per matching request", async () => {
    const calls: string[] = []
    const pass = defineMiddleware(({ event, next }) => {
      calls.push(event.url.pathname)
      return next()
    })
    const app = served(
      root({
        middleware: [
          { route: "/api/**", handler: pass },
          { route: "/docs/a", handler: pass },
        ],
      }),
    )
    for (const path of ["/about", "/api/item", "/docs/b", "/docs/a"]) await (await app.fetch(get(path))).text()
    expect(calls).toEqual(["/api/item", "/docs/a"])
  })
  test("removing a second listener keeps the first until it too is removed", async () => {
    const app = served()
    let calls = 0
    const ask = () => app.fetch(get("/api/item"))
    await ask()
    const stop = app.hooks.hook("request", () => void calls++)
    await ask()
    app.hooks.hook("request", () => void calls++)()
    app.hooks.hook("error", () => {})()
    await ask()
    stop()
    await ask()
    expect(calls).toBe(2)
  })
})

const root = (server: ServerDefinition): Partial<AppHandlerOptions> => ({
  serverRoot: [{ door: "server/index.ts", server }],
})

test("request next can retry when setting context throws", async () => {
  const middleware = defineMiddleware(({ next }) => {
    const context = {
      get x() {
        throw new Error("context")
      },
    }
    expect(() => next({ context })).toThrow("context")
    return next()
  })
  const handler = createAppHandler({ ...OPTIONS(), ...root({ middleware: [middleware] }) })
  expect(await (await handler.fetch(get("/api/item"))).json()).toEqual({ item: 1 })
})

describe("callback order inside next", () => {
  for (const outer of ["function", "request"])
    for (const kind of ["plain", "validated", "empty POST", "rewrite"])
      for (const fallsThrough of [true, false]) {
        test(`${outer} middleware around ${kind} with synchronous fallthrough ${fallsThrough}`, async () => {
          const order: string[] = []
          const outside = defineMiddleware(({ event, next }) => {
            try {
              const answer = next()
              event.context.x = 1
              return answer
            } finally {
              order.push("finally")
            }
          })
          const fall = defineMiddleware(() => {
            order.push("fall")
          })
          const method = kind === "empty POST" ? "POST" : "GET"
          const fn = defineHandler({
            route: "/target",
            method,
            middleware: [...(outer === "function" ? [outside] : []), ...(fallsThrough ? [fall] : [])],
            ...(kind === "validated"
              ? {
                  input: {
                    "~standard": {
                      version: 1 as const,
                      vendor: "test",
                      validate(value: unknown) {
                        order.push("validate")
                        return { value }
                      },
                    },
                  },
                }
              : {}),
            handler: (_input: unknown, { event }: HandlerContext) => {
              order.push("handler")
              return { x: event.context.x }
            },
          })
          const handler = createAppHandler({
            ...OPTIONS(),
            ...root({ middleware: outer === "request" ? [outside] : [] }),
            routeRules: { "/source": { rewrite: "/target" } },
            serverRoutes: [
              {
                name: "target",
                path: "/target",
                method,
                fn: { id: "0123456789abcdef", name: "target", file: "server/target.ts", export: "target", raw: false },
                handler: async () => ({ default: fn }),
              },
            ],
          })
          const run = () => handler.fetch(get(kind === "rewrite" ? "/source" : "/target", { method }))
          await (await run()).text()
          order.length = 0
          const response = await run()
          const checked = kind === "validated"
          if (fallsThrough) expect(order).toEqual(["fall", "finally", ...(checked ? ["validate"] : []), "handler"])
          else expect(order).toEqual(checked ? ["validate", "finally", "handler"] : ["handler", "finally"])
          expect(await response.json()).toEqual(fallsThrough || checked ? { x: 1 } : {})
        })
      }

  for (const rewritePage of [false, true])
    test(`request next reaches a page after its caller returns with rewrite ${rewritePage}`, async () => {
      const order: string[] = []
      const outside = defineMiddleware(({ next }) => {
        const answer = next()
        order.push("return")
        return answer
      })
      const handler = createAppHandler({
        ...OPTIONS(),
        ...root({ middleware: rewritePage ? [outside, defineMiddleware(() => rewrite("/about"))] : [outside] }),
        adapter: {
          render: async () => {
            order.push("render")
            return { body: "<p>about</p>" }
          },
        },
      })
      const response = await handler.fetch(get(rewritePage ? "/source" : "/about"))
      expect(response.status).toBe(200)
      expect(order).toEqual(["return", "render"])
    })
})

describe("app code that goes on after the answer", () => {
  afterEach(() => setReroute(undefined))

  /** An app whose `/api/pay` counts its calls. */
  const paying = (options: Partial<AppHandlerOptions>) => {
    const paid = { calls: 0 }
    const handler = createAppHandler({
      ...OPTIONS(),
      serverRoutes: rawRoutes([
        {
          name: "pay",
          path: "/api/pay",
          method: "POST",
          handler: async () => ({ default: eventHandler(() => ({ paid: ++paid.calls })) }),
        },
      ]),
      ...options,
    })
    return { paid, pay: (path = "/api/pay") => handler.fetch(get(path, { method: "POST" })) }
  }
  const TIMEOUT = { routeRules: { "/api/**": { timeout: 0.02 } } }
  const errorOf = (answer: Promise<unknown>) =>
    answer.then(
      () => undefined,
      (error: unknown) => error,
    )

  test("a next() called after the rule's timeout answered is refused, and the handler does not run", async () => {
    const released = Promise.withResolvers<void>()
    const late = Promise.withResolvers<unknown>()
    const { paid, pay } = paying({
      ...TIMEOUT,
      ...root({
        middleware: [
          defineMiddleware(async ({ next }) => {
            await released.promise
            const answer = next()
            late.resolve(errorOf(answer))
            return answer
          }),
        ],
      }),
    })
    expect((await pay()).status).toBe(504)
    released.resolve()
    expect(await late.promise).toMatchObject({ code: "HAMUR_E2170" })
    expect(paid.calls).toBe(0)
  })

  test("a next() called after the middleware itself answered is refused", async () => {
    const released = Promise.withResolvers<void>()
    const late = Promise.withResolvers<unknown>()
    const { paid, pay } = paying(
      root({
        middleware: [
          defineMiddleware(({ next }) => {
            void released.promise.then(() => late.resolve(errorOf(next())))
            return { answered: true }
          }),
        ],
      }),
    )
    expect(await (await pay()).json()).toEqual({ answered: true })
    released.resolve()
    expect(await late.promise).toMatchObject({ code: "HAMUR_E2170" })
    expect(paid.calls).toBe(0)
  })

  test.each(["load", "handler"])("a late middleware %s cannot start more work after a 504", async (stage) => {
    const released = Promise.withResolvers<void>()
    const seen: string[] = []
    const { paid, pay } = paying({
      ...TIMEOUT,
      serverMiddleware: [
        {
          name: "slow",
          handler: async () => {
            if (stage === "load") await released.promise
            return {
              default: eventHandler(async (event) => {
                seen.push("first" + event.url.search)
                await released.promise
              }) as never,
            }
          },
        },
        {
          name: "second",
          handler: async () => ({
            default: eventHandler((event) => {
              seen.push("second" + event.url.search)
            }) as never,
          }),
        },
      ],
    })
    expect((await pay()).status).toBe(504)
    released.resolve()
    expect((await pay("/api/pay?live")).status).toBe(200)
    expect(paid.calls).toBe(1)
    expect(seen).toEqual(stage === "load" ? ["first?live", "second?live"] : ["first", "first?live", "second?live"])
  })

  test("a server middleware or a reroute slower than the rule's timeout does not reach the handler", async () => {
    const released = Promise.withResolvers<void>()
    const file = paying({
      ...TIMEOUT,
      serverMiddleware: [
        { name: "slow", handler: async () => ({ default: eventHandler(() => released.promise) as never }) },
      ],
    })
    expect((await file.pay()).status).toBe(504)
    setReroute({ input: () => released.promise.then(() => undefined) })
    const rerouted = paying(TIMEOUT)
    expect((await rerouted.pay()).status).toBe(504)
    released.resolve()
    await Bun.sleep(20)
    expect([file.paid.calls, rerouted.paid.calls]).toEqual([0, 0])
  })

  test("a rewrite returned after the rule's timeout answered does not reach the handler", async () => {
    const released = Promise.withResolvers<void>()
    const { paid, pay } = paying({
      ...TIMEOUT,
      ...root({
        middleware: [
          defineMiddleware(async () => {
            await released.promise
            return rewrite("/api/pay")
          }),
        ],
      }),
    })
    expect((await pay("/api/start")).status).toBe(504)
    released.resolve()
    await Bun.sleep(20)
    expect(paid.calls).toBe(0)
  })

  test("a rewrite's target that runs as the timeout answers does not reach its handler", async () => {
    const released = Promise.withResolvers<void>()
    const late = Promise.withResolvers<unknown>()
    const { paid, pay } = paying({
      ...TIMEOUT,
      ...root({
        middleware: [
          defineMiddleware(() => rewrite("/api/pay")),
          defineMiddleware(async ({ next }) => {
            await released.promise
            const answer = next()
            late.resolve(errorOf(answer))
            return answer
          }),
        ],
      }),
    })
    expect((await pay("/api/start")).status).toBe(504)
    released.resolve()
    expect(await late.promise).toMatchObject({ code: "HAMUR_E2170" })
    expect(paid.calls).toBe(0)
  })

  test("a next() kept by the middleware that rewrote is refused while the target runs", async () => {
    let kept: (() => Promise<unknown>) | undefined
    let refused: unknown
    const { paid, pay } = paying(
      root({
        middleware: [
          defineMiddleware(({ next }) => {
            kept = () => next()
            return rewrite("/api/other")
          }),
          defineMiddleware(async () => {
            refused = await errorOf(kept!())
            return { held: true }
          }),
        ],
      }),
    )
    expect(await (await pay()).json()).toEqual({ held: true })
    expect(refused).toMatchObject({ code: "HAMUR_E2170" })
    expect(paid.calls).toBe(0)
  })

  test("a next() called in time reaches the handler", async () => {
    const { paid, pay } = paying({
      routeRules: { "/api/**": { timeout: 30 } },
      ...root({ middleware: [defineMiddleware(({ next }) => next())] }),
    })
    expect(await (await pay()).json()).toEqual({ paid: 1 })
    expect(paid.calls).toBe(1)
  })
})

test("every kind of rewrite renders its target in an app with request middleware", async () => {
  const rewriting = (name: string, path: string, middleware: () => unknown): LazyRoute => ({
    ...page(name, path),
    component: async () => ({ default: name, meta: { middleware: [middleware] } }) as never,
  })
  setReroute({ input: (url) => (url.pathname === "/mapped" ? "/login" : undefined) })
  try {
    const handler = createAppHandler({
      ...OPTIONS(),
      routes: [
        page("login", "/login"),
        rewriting("admin", "/admin", () => rewrite("/login", { status: 401 })),
        rewriting("twice", "/twice", () => rewrite("/admin")),
      ],
      routeRules: { "/ruled": { rewrite: "/login" }, "/ruled-twice": { rewrite: "/admin" } },
      serverMiddleware: [
        {
          name: "file",
          handler: async () => ({
            default: eventHandler((event) => {
              if (event.url.pathname === "/file") throw rewrite("/login")
            }) as never,
          }),
        },
      ],
      ...root({
        middleware: [
          defineMiddleware(({ next }) => next()),
          defineMiddleware(({ event }) => (event.url.pathname === "/listed" ? rewrite("/login") : undefined)),
        ],
      }),
    })
    const answered: Record<string, [number, boolean]> = {}
    for (const path of ["/admin", "/twice", "/ruled", "/ruled-twice", "/mapped", "/file", "/listed"]) {
      const answer = await handler.fetch(get(path, { headers: { accept: "text/html" } }))
      answered[path] = [answer.status, (await answer.text()).includes("<p>login</p>")]
    }
    expect(answered).toEqual({
      "/admin": [401, true],
      "/twice": [401, true],
      "/ruled": [200, true],
      "/ruled-twice": [401, true],
      "/mapped": [200, true],
      "/file": [200, true],
      "/listed": [200, true],
    })
  } finally {
    setReroute(undefined)
  }
})

test("a rewrite's target has the app's body limit, not the one assertBodySize() set before it", async () => {
  const handler = createAppHandler({
    ...OPTIONS(),
    serverRoutes: rawRoutes([
      {
        name: "echo",
        path: "/api/echo",
        method: "POST",
        handler: async () => ({ default: eventHandler((event) => readBody(event)) }),
      },
    ]),
    ...root({
      middleware: [
        defineMiddleware(({ event }) => {
          assertBodySize(event, 4)
          return rewrite("/api/echo")
        }),
      ],
    }),
  })
  const body = { text: "longer than four bytes" }
  const answer = await handler.fetch(
    get("/start", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  )
  expect([answer.status, await answer.json()]).toEqual([200, body])
})

test("an unsafe request that reaches notFound() of a custom pipeline past the API stages gets the JSON 404", async () => {
  const missing = async (fetch: PipelineFetch, path: string) => {
    const handler = createAppHandler({
      ...OPTIONS(),
      serverRoutes: rawRoutes([
        {
          name: "legacy",
          path: "/old/:x",
          handler: async () => ({ default: fromNodeHandler((_req, _res, next) => next()) }),
        },
      ]),
      ...root({ fetch }),
    })
    const answer = await handler.fetch(get(path, { method: "POST", headers: { accept: "*/*" } }))
    return [answer.status, answer.headers.get("content-type")?.includes("json")]
  }
  expect(await missing(pipeline(middleware(), notFound()), "/missing")).toEqual([404, true])
  expect(await missing(pipeline(serverRoutes(), notFound()), "/old/gone")).toEqual([404, true])
})

test("a beforeResponse hook added while a request runs is called for that request", async () => {
  const seen: number[] = []
  const handler: ReturnType<typeof createAppHandler> = createAppHandler({
    ...OPTIONS(),
    serverRoutes: rawRoutes([
      {
        name: "adds",
        path: "/adds",
        handler: async () => ({
          default: eventHandler(() => {
            handler.hooks.hookOnce("beforeResponse", (_event, response) => void seen.push(response.status))
            return { added: true }
          }),
        }),
      },
    ]),
  })
  expect(await (await handler.fetch(get("/adds"))).json()).toEqual({ added: true })
  expect(seen).toEqual([200])
})

const HEALTH = { server: { health: { path: "/up" } } }

test("while the plugins start, the health path answers and every other request waits for them", async () => {
  const { promise, resolve } = Promise.withResolvers<void>()
  const handler = createAppHandler({ ...OPTIONS(), ...HEALTH, ...withPlugin(() => promise) })
  let answered = false
  const waiting = handler.fetch(get("/api/item")).then((response) => {
    answered = true
    return response
  })
  const starting = await handler.fetch(get("/up"))
  expect([starting.status, await starting.json()]).toEqual([503, { status: "starting" }])
  expect(answered).toBe(false)
  resolve()
  expect(await (await waiting).json()).toEqual({ item: 1 })
  const ready = await handler.fetch(get("/up"))
  expect([ready.status, await ready.json()]).toEqual([200, { status: "ok" }])
})

test("after a failed start every path but the health path answers its error", async () => {
  const handler = createAppHandler({
    ...OPTIONS(),
    ...HEALTH,
    ...withPlugin(() => {
      throw new Error("no database")
    }),
  })
  for (const path of ["/api/item", "/about", "/nope", "/api/item"])
    expect((await handler.fetch(get(path))).status).toBe(500)
  expect(await (await handler.fetch(get("/up"))).json()).toEqual({ status: "starting" })
})

describe("the answer of a returned value", () => {
  const answering = (
    handle: (event: HamurEvent) => { item: number },
    options: Partial<AppHandlerOptions> = {},
    raw = false,
  ) =>
    createAppHandler({
      ...OPTIONS(),
      serverRoutes: [
        {
          name: "value",
          path: "/api/value",
          method: "GET",
          fn: { id: "0123456789abcdef", name: "value", file: "server/value.ts", export: "value", raw },
          handler: async () => ({
            default: defineHandler({
              method: "GET",
              route: "/api/value",
              raw,
              handler: (_input: unknown, { event }: HandlerContext) => handle(event),
            }),
          }),
        },
      ],
      ...options,
    })

  const headersOf = async (
    handler: ReturnType<typeof createAppHandler>,
    platform?: Parameters<typeof handler.fetch>[1],
  ) => {
    const answer = await handler.fetch(get("/api/value"), platform)
    await answer.text()
    return Object.fromEntries(answer.headers)
  }

  test("has the headers every step gives it, when the handler set none", async () => {
    const handler = answering(() => ({ item: 1 }))
    const headers = await headersOf(handler)
    expect(headers["content-type"]).toBe("application/json; charset=utf-8")
    expect(headers["x-content-type-options"]).toBe("nosniff")
    expect(await headersOf(handler)).toEqual(headers)
    expect(await headersOf(answering(() => ({ item: 1 })))).toEqual(headers)
  })

  test("raw JSON retains status and serialization writes independently on each request", async () => {
    let count = 0
    const handler = answering(
      (event) => {
        event.response.status = 201
        event.response.statusText = "Stored"
        if (++count === 2) setHeader(event, "content-type", "application/vnd.item+json")
        return {
          item: count,
          toJSON() {
            if (count === 3) setHeader(event, "x-content-type-options", "own")
            return { item: count }
          },
        }
      },
      {},
      true,
    )
    for (const item of [1, 2, 3, 4]) {
      const answer = await handler.fetch(get("/api/value"))
      expect([answer.status, answer.statusText]).toEqual([201, "Stored"])
      expect(answer.headers.get("content-type")).toBe(
        item === 2 ? "application/vnd.item+json" : "application/json; charset=utf-8",
      )
      expect(answer.headers.get("x-content-type-options")).toBe(item === 3 ? "own" : "nosniff")
      answer.headers.set("x-content-type-options", "changed")
      expect(await answer.json()).toEqual({ item })
    }
  })

  test.each([false, true])(
    "headers written while the value is serialized win over the app's (raw: %p)",
    async (raw) => {
      const handler = answering(
        (event) => ({
          item: 1,
          toJSON() {
            setHeader(event, "x-content-type-options", "own")
            return { item: 1 }
          },
        }),
        {},
        raw,
      )
      expect((await headersOf(handler))["x-content-type-options"]).toBe("own")
    },
  )

  test.each([false, true])("headers that work left running writes in time are all kept (raw: %p)", async (raw) => {
    let turns = 0
    const handler = answering(
      (async (event: HamurEvent) => {
        const left = turns
        void (async () => {
          for (let turn = 0; turn < left; turn++) await undefined
          setHeader(event, "x-late", "1")
          setHeader(event, "x-content-type-options", "own")
          setHeader(event, "etag", '"v"')
        })()
        await undefined
        return { item: 1 }
      }) as never,
      {},
      raw,
    )
    await handler.fetch(get("/api/value"))
    const kept: boolean[] = []
    for (turns = 0; turns < 24; turns++) {
      const { headers } = await handler.fetch(get("/api/value"))
      const again = await handler.fetch(get("/api/value", { headers: { "if-none-match": '"v"' } }))
      const late = headers.has("x-late")
      kept.push(late)
      expect([turns, headers.get("x-content-type-options"), again.status]).toEqual([
        turns,
        late ? "own" : "nosniff",
        late ? 304 : 200,
      ])
    }
    expect(kept[0]).toBe(true)
  })

  test("request middleware sees raw JSON before security headers are added", async () => {
    let seen: string | null | undefined
    const middleware = defineMiddleware(async ({ next }) => {
      const answer = (await next()) as Response
      seen = answer.headers.get("x-content-type-options")
      return answer
    })
    const headers = await headersOf(answering(() => ({ item: 1 }), root({ middleware: [middleware] }), true))
    expect(seen).toBeNull()
    expect(headers["x-content-type-options"]).toBe("nosniff")
  })

  test("keeps the headers the handler set, one of them a security header", async () => {
    const headers = await headersOf(
      answering((event) => {
        event.response.headers.set("x-content-type-options", "own")
        event.response.headers.set("x-own", "1")
        return { item: 1 }
      }),
    )
    expect(headers).toMatchObject({ "x-content-type-options": "own", "x-own": "1" })
  })

  for (const kind of ["private", "borrowed", "assigned"] as const)
    test(`next sees the handler headers and applies only later changes to ${kind} headers`, async () => {
      const middleware = defineMiddleware(async ({ event, next }) => {
        if (kind === "assigned") event.response.headers = new Headers()
        setHeader(event, "x-same", "initial")
        const saved = kind === "private" ? undefined : event.response.headers
        const answer = (await next()) as Response
        answer.headers.set("x-same", "own")
        if (saved) {
          expect(event.response.headers).toBe(saved)
          Headers.prototype.set.call(saved, "x-later", "one")
        } else setHeader(event, "x-later", "one")
        setHeader(event, "x-same", "initial")
        return answer
      })
      const outer = defineMiddleware(async ({ event, next }) => {
        const answer = (await next()) as Response
        expect(answer.headers.get("x-later")).toBe("one")
        event.response.headers.append("x-later", "two")
        event.response.headers.append("set-cookie", "a=1")
        event.response.headers.append("set-cookie", "b=2")
        return answer
      })
      const handler = answering(
        (event) => {
          setHeader(event, "set-cookie", "a=1")
          return { item: 1 }
        },
        root({ middleware: [outer, middleware] }),
      )
      const answer = await handler.fetch(get("/api/value"))
      expect(answer.headers.get("x-same")).toBe("own")
      expect(answer.headers.get("x-later")).toBe("one, two")
      expect(answer.headers.getSetCookie()).toEqual(["a=1", "b=2"])
    })

  for (const initial of [true, false])
    test(`a replacement after next keeps cookie writes during serialization with initial headers ${initial}`, async () => {
      const middleware = defineMiddleware(async ({ event, next }) => {
        if (initial) setHeader(event, "x-a", "1")
        await next()
        return {
          toJSON() {
            setCookie(event, "sid", "1")
            return {}
          },
        }
      })
      const handler = answering(() => ({ item: 1 }), root({ middleware: [middleware] }))
      const answer = await handler.fetch(get("/api/value"))
      expect(answer.headers.get("x-a")).toBe(initial ? "1" : null)
      expect(answer.headers.getSetCookie().map((line) => line.split(";")[0])).toEqual(["sid=1"])
    })

  test("a replacement after next keeps native header changes and deletions during serialization", async () => {
    const middleware = defineMiddleware(async ({ event, next }) => {
      setHeader(event, "x-remove", "old")
      await next()
      return {
        toJSON() {
          event.response.headers.set("x-new", "1")
          event.response.headers.delete("x-remove")
          return {}
        },
      }
    })
    const answer = await answering(() => ({ item: 1 }), root({ middleware: [middleware] })).fetch(get("/api/value"))
    expect(answer.headers.get("x-new")).toBe("1")
    expect(answer.headers.has("x-remove")).toBe(false)
  })

  test("a rewrite after next keeps only the cookie written during target serialization", async () => {
    const middleware = defineMiddleware(async ({ event, next }) => {
      setCookie(event, "sid", "old")
      await next()
      return rewrite("/api/value?target=1")
    })
    const handler = answering(
      (event) =>
        Object.defineProperty({ item: 1 }, "toJSON", {
          value() {
            if (event.url.search) setCookie(event, "sid", "new")
            return { item: 1 }
          },
        }),
      root({ middleware: [middleware] }),
    )
    const answer = await handler.fetch(get("/api/value"))
    expect(answer.status).toBe(200)
    expect(answer.headers.getSetCookie().map((line) => line.split(";")[0])).toEqual(["sid=new"])
  })

  test("a change of the whole event header list after next keeps the original response fields", async () => {
    const middleware = defineMiddleware(async ({ event, next }) => {
      const before = event.response.headers
      before.set("x-kept", "first")
      const answer = await next()
      event.response.headers = new Headers({ "x-new": "after" })
      before.set("x-new", "after")
      return answer
    })
    expect(await headersOf(answering(() => ({ item: 1 }), root({ middleware: [middleware] })))).toMatchObject({
      "x-new": "after",
      "x-kept": "first",
    })
  })

  test("has the validator a route rule set, which a conditional request is answered by", async () => {
    const handler = answering(() => ({ item: 1 }), { routeRules: { "/api/**": { headers: { etag: '"one"' } } } })
    const answer = await handler.fetch(get("/api/value", { headers: { "if-none-match": '"one"' } }))
    expect(answer.status).toBe(304)
  })

  test("has the cache headers of its isr, not one server.securityHeaders names", async () => {
    const handler = answering(() => ({ item: 1 }), {
      runtime: { name: "netlify" },
      cdnCacheHeader: "netlify-cdn-cache-control",
      routeRules: { "/api/value": { isr: 60 } },
      server: { securityHeaders: { "x-frame-options": "DENY", "cache-control": "no-store" } },
    })
    expect(await headersOf(handler)).toMatchObject({
      "cache-control": "public, max-age=0, must-revalidate",
      "netlify-cdn-cache-control": "public, durable, s-maxage=60, stale-while-revalidate=31536000",
      "x-frame-options": "DENY",
    })
  })

  test("has the validator server.securityHeaders names, which a conditional request is answered by", async () => {
    const date = "Thu, 01 Jan 2026 00:00:00 GMT"
    for (const [name, value, condition] of [
      ["etag", '"one"', "if-none-match"],
      ["last-modified", date, "if-modified-since"],
    ] as const) {
      const handler = answering(() => ({ item: 1 }), { server: { securityHeaders: { [name]: value } } })
      const answer = await handler.fetch(get("/api/value", { headers: { [condition]: value } }))
      expect([name, answer.status]).toEqual([name, 304])
    }
  })

  test("keeps the headers of a cors rule when the handler assigns a spread of event.response", async () => {
    const handler = answering(
      (event) => {
        event.response = { ...event.response, status: 202 }
        return { item: 1 }
      },
      { routeRules: { "/api/**": { cors: true } } },
    )
    const answer = await handler.fetch(get("/api/value", { headers: { origin: "https://other.example" } }))
    expect([answer.status, answer.headers.get("access-control-allow-origin")]).toEqual([202, "*"])
  })

  test("has no security header yet where a middleware reads it from next()", async () => {
    let seen: string | null | undefined
    const headers = await headersOf(
      answering(() => ({ item: 1 }), {
        ...root({
          middleware: [
            defineMiddleware(async ({ next }) => {
              const answer = (await next()) as Response
              seen = answer.headers.get("x-content-type-options")
              return answer
            }),
          ],
        }),
      }),
    )
    expect(seen).toBeNull()
    expect(headers["x-content-type-options"]).toBe("nosniff")
  })

  test("has the request id and after work a beforeResponse hook asks for", async () => {
    const ran: string[] = []
    const handler = answering(() => ({ item: 1 }))
    handler.hooks.hook("beforeResponse", (event) => {
      getRequestId(event)
      after(event, () => void ran.push("after"))
    })
    const headers = await headersOf(handler)
    expect(headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/)
    await Bun.sleep(10)
    expect(ran).toEqual(["after"])
  })

  test("calls the platform's waitUntil once, with no afterResponse hook", async () => {
    let waits = 0
    await headersOf(
      answering(() => ({ item: 1 })),
      { waitUntil: () => void waits++ },
    )
    expect(waits).toBe(1)
  })

  test("runs an after() called once it was handed back at once", async () => {
    const ran: string[] = []
    let event!: HamurEvent
    await headersOf(
      answering((given) => {
        event = given
        return { item: 1 }
      }),
    )
    after(event, () => void ran.push("late"))
    await Bun.sleep(10)
    expect(ran).toEqual(["late"])
  })
})

test("a guarded path under a param and a catch-all asks for its password in every spelling", async () => {
  const handler = createAppHandler({
    ...OPTIONS(),
    serverRoutes: rawRoutes([
      { name: "user", path: "/users/:id", handler: async () => ({ default: eventHandler(() => ({ user: true })) }) },
    ]),
    routeRules: {
      "/users/root": { basicAuth: { username: "a", password: "b" } },
      "/docs/secret/**": { basicAuth: { username: "a", password: "b" } },
      "/shut": { ipRestriction: { allow: ["203.0.113.1"] } },
      "/open": { rewrite: "/users/root" },
    },
  })
  const status = async (path: string, method = "GET") =>
    (await handler.fetch(get(path, { method }), { address: "203.0.113.7" })).status
  for (const path of ["/users/root", "/users/root/", "/users/%72oot", "/docs/secret", "/docs/secret/a//b", "/open"])
    expect([path, await status(path)]).toEqual([path, 401])
  expect(await status("/users/root", "PURGE")).toBe(401)
  expect(await status("/shut")).toBe(403)
  expect([await status("/users/1"), await status("/docs/a")]).toEqual([200, 200])
})

test("getRouteRules gives the matching rule, the target's after a rewrite", async () => {
  const handler = createAppHandler({
    ...OPTIONS(),
    serverRoutes: rawRoutes(
      ["/api/ruled", "/other/ruled"].map((path) => ({
        name: path,
        path,
        handler: async () => ({ default: eventHandler((event) => getRouteRules(event)) }),
      })),
    ),
    routeRules: {
      "/api/**": { headers: { "x-api": "1" } },
      "/api/ruled": { bodyLimit: 9 },
      "/from": { rewrite: "/api/ruled", headers: { "x-from": "1" } },
    },
  })
  const answer = async (path: string) => handler.fetch(get(path))
  const ruled = { headers: { "x-api": "1" }, bodyLimit: 9 }
  expect(await (await answer("/api/ruled")).json()).toEqual(ruled)
  expect(await (await answer("/other/ruled")).json()).toEqual({})
  const rewritten = await answer("/from")
  expect([rewritten.headers.get("x-from"), rewritten.headers.get("x-api")]).toEqual(["1", "1"])
  expect(await rewritten.json()).toEqual(ruled)
})

test("an unrelated access rule leaves a route and its cache headers alone", async () => {
  const response = await served({ routeRules: { "/office/**": { ipRestriction: { allow: ["10.0.0.0/8"] } } } }).fetch(
    get("/api/item"),
  )
  expect(await response.json()).toEqual({ item: 1 })
  expect(response.headers.has("cache-tag")).toBe(false)
})
test("a request hook added after the start runs from the next request", async () => {
  const handler = createAppHandler(OPTIONS())
  await handler.fetch(get("/api/item"))
  let calls = 0
  const stop = handler.hooks.hook("request", () => void calls++)
  await handler.fetch(get("/api/item"))
  stop()
  await handler.fetch(get("/api/item"))
  expect(calls).toBe(1)
})

test("a late answer step belongs only to its request while another call of the same route is suspended", async () => {
  const started = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  const done = Promise.withResolvers<void>()
  const seen: string[] = []
  const current = () => useEvent()
  const handler = createAppHandler({
    ...OPTIONS(),
    asyncContext: () => new AsyncLocalStorage<RequestStore>(),
    serverRoutes: rawRoutes([
      {
        name: "overlap",
        path: "/overlap",
        handler: async () => ({
          default: eventHandler(async (event) => {
            if (event.url.search) {
              event.params.token = "first"
              started.resolve()
              await resume.promise
              return new Response(current() === event ? (event.params.token as string) : "wrong event")
            }
            const earlier = event.params.token
            event.params.token = "second"
            return { earlier: earlier ?? null }
          }),
        }),
      },
    ]),
  })
  const first = handler.fetch(get("/overlap?wait"))
  await started.promise
  handler.hooks.hookOnce("beforeResponse", (event) => {
    getRequestId(event)
    after(event, () => {
      seen.push("after")
      if (seen.length === 2) done.resolve()
    })
    onDispose(event, () => {
      seen.push("dispose")
      if (seen.length === 2) done.resolve()
    })
  })
  const second = await handler.fetch(get("/overlap"))
  resume.resolve()
  expect(await second.json()).toEqual({ earlier: null })
  expect(second.headers.has("x-request-id")).toBe(true)
  const response = await first
  expect(await response.text()).toBe("first")
  expect(response.headers.has("x-request-id")).toBe(false)
  expect(response.headers.get("x-content-type-options")).toBe("nosniff")
  await done.promise
  expect(seen.sort()).toEqual(["after", "dispose"])
})

test("writing to an exact route's empty params stays with that request", async () => {
  const handler = createAppHandler({
    ...OPTIONS(),
    serverRoutes: rawRoutes([
      {
        name: "exact",
        path: "/exact",
        handler: async () => ({
          default: eventHandler((event) => {
            const previous = event.params.local
            event.params.local = "written"
            return { previous: previous ?? null }
          }),
        }),
      },
    ]),
  })
  for (let i = 0; i < 3; i++) expect(await (await handler.fetch(get("/exact"))).json()).toEqual({ previous: null })
})

test("two rewrites keep one event while a nested fetch gets its own request and answer", async () => {
  let original: HamurEvent | undefined
  let id = ""
  const handler = createAppHandler({
    ...OPTIONS(),
    asyncContext: () => new AsyncLocalStorage<RequestStore>(),
    routeRules: {
      "/from": { rewrite: "/middle", headers: { "x-from": "yes" } },
      "/middle": { rewrite: "/end" },
      "/end": { headers: { "x-end": "yes" } },
      "/inner": { headers: { "x-inner": "yes" } },
    },
    serverRoutes: rawRoutes([
      {
        name: "end",
        path: "/end",
        handler: async () => ({
          default: eventHandler(async (event) => {
            const inner = await $fetch("/inner")
            return { same: event === original && useEvent() === event, path: event.url.pathname, inner }
          }),
        }),
      },
      {
        name: "inner",
        path: "/inner",
        handler: async () => ({
          default: eventHandler((event) => ({
            own: event !== original && event === useEvent(),
            path: event.url.pathname,
          })),
        }),
      },
    ]),
  })
  handler.hooks.hookOnce("request", (event) => {
    original = event
    id = getRequestId(event)
  })
  const response = await handler.fetch(get("/from"))
  expect(await response.json()).toEqual({ same: true, path: "/end", inner: { own: true, path: "/inner" } })
  expect(response.headers.get("x-request-id")).toBe(id)
  expect(response.headers.get("x-from")).toBe("yes")
  expect(response.headers.get("x-end")).toBe("yes")
  expect(response.headers.has("x-inner")).toBe(false)
})

test("middleware can answer before a matching page runs its parameter check", async () => {
  const seen: string[] = []
  setParamMatchers({
    known: {
      file: "app/params/known.ts",
      match: () => {
        seen.push("matcher")
        return true
      },
    },
  })
  try {
    const app = served({
      routes: [{ ...page("item", "/items/:id"), matchers: { id: "known" } }],
      ...root({
        middleware: [
          defineMiddleware(() => {
            seen.push("middleware")
            return new Response("short")
          }),
        ],
      }),
    })
    app.hooks.hook("request", () => void seen.push("hook"))
    expect(await (await app.fetch(get("/items/42"))).text()).toBe("short")
    expect(seen).toEqual(["hook", "middleware"])
  } finally {
    setParamMatchers({})
  }
})

test("an app matcher keeps each route's terminal and each call's params separate", async () => {
  setParamMatchers({ known: { file: "app/params/known.ts", match: () => true } })
  try {
    const { fetch } = served({
      routes: [{ ...page("item", "/items/:id"), matchers: { id: "known" } }],
      serverRoutes: rawRoutes(
        ["a", "b"].map((name) => ({
          name,
          path: "/api/" + name + "/:id",
          method: "GET",
          handler: async () => ({ default: eventHandler((event) => ({ name, id: event.params.id })) }),
        })),
      ),
    })
    const answers = await Promise.all(
      ["a/1", "b/2", "a/3"].map(async (path) => (await fetch(get("/api/" + path))).json()),
    )
    expect(answers).toEqual([
      { name: "a", id: "1" },
      { name: "b", id: "2" },
      { name: "a", id: "3" },
    ])
  } finally {
    setParamMatchers({})
  }
})

function jsonPost() {
  return createAppHandler({
    ...OPTIONS(),
    server: { maxBodySize: 8 },
    serverRoutes: [
      {
        name: "echo",
        path: "/echo",
        method: "POST",
        fn: { id: "0123456789abcdef", name: "echo", file: "server/echo.ts", export: "echo", raw: false },
        handler: async () => ({
          default: defineHandler({ method: "POST", route: "/echo", handler: (input: { x: number }) => input }),
        }),
      },
    ],
  })
}

test("in dev the 500 of a route's first requests shows the stack of what the handler threw", async () => {
  const thrown = new Error("no table")
  const shown: unknown[] = []
  for (const method of ["GET", "POST"] as const) {
    const handler = createAppHandler({
      ...OPTIONS(),
      dev: true,
      writeLine: () => {},
      errorStack: async (error: unknown) => {
        shown.push(error)
        return ["at late (server/late.ts:1:1)"]
      },
      serverRoutes: [
        {
          name: "late",
          path: "/late",
          method,
          fn: { id: "0123456789abcdef", name: "late", file: "server/late.ts", export: "late", raw: false },
          handler: async () => ({
            default: defineHandler({
              method,
              route: "/late",
              handler: async () => {
                await Promise.resolve()
                throw thrown
              },
            }),
          }),
        },
      ],
    })
    const send = () =>
      handler.fetch(
        get("/late", {
          method,
          headers: { accept: "application/json", "content-type": "application/json" },
          ...(method === "POST" ? { body: "{}" } : {}),
        }),
      )
    const answers = [...(await Promise.all([send(), send()])), await send()]
    expect(answers.map((answer) => answer.status)).toEqual([500, 500, 500])
  }
  expect(shown).toHaveLength(6)
  for (const error of shown) expect(error).toBe(thrown)
})

test("JSON route checks the declared length and the bytes it actually receives", async () => {
  const handler = jsonPost()
  const send = async (length: string[], body = '{"x":1}', chunked = false) => {
    const headers = new Headers({ "content-type": "application/json" })
    for (const value of length) headers.append("content-length", value)
    if (chunked) headers.set("transfer-encoding", "chunked")
    const sent = chunked
      ? new ReadableStream<Uint8Array>({
          start(controller) {
            const bytes = new TextEncoder().encode(body)
            controller.enqueue(bytes.slice(0, 4))
            controller.enqueue(bytes.slice(4))
            controller.close()
          },
        })
      : body
    const response = await handler.fetch(get("/echo", { method: "POST", headers, body: sent }))
    return response.status === 200 ? await response.json() : response.status
  }
  for (const lengths of [[], ["7"], ["7", "7"], ["bad"], ["2"]]) {
    expect(await send(lengths)).toEqual({ x: 1 })
    expect(await send(lengths, '{"x":1234}')).toBe(413)
  }
  expect(await send(["9"])).toBe(413)
  expect(await send([], '{"x":1}', true)).toEqual({ x: 1 })
  expect(await send([], '{"x":1234}', true)).toBe(413)
})

test("only JSON reaches a JSON route and cross-origin forms still stop at the origin check", async () => {
  const handler = jsonPost()
  const send = (type: string) =>
    handler.fetch(
      get("/echo", {
        method: "POST",
        body: '{"x":1}',
        headers: { "content-type": type, origin: "https://other.example" },
      }),
    )
  for (const type of [
    "application/json",
    "APPLICATION/JSON",
    "application/json;charset=utf-8",
    " Application/JSON  ; charset=UTF-8 ",
  ]) {
    const response = await send(type)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ x: 1 })
  }
  for (const type of ["application/json, text/plain", "text/plain, application/json", "application/ json"]) {
    const response = await send(type)
    expect(response.status).toBe(415)
    expect(response.headers.get("accept-post")).toBe("application/json")
  }
  for (const type of ["text/plain", "multipart/form-data; boundary=a", "application/x-www-form-urlencoded"]) {
    expect((await send(type)).status).toBe(403)
  }
})

describe("an unmatched request", () => {
  const json = "application/json"
  const miss = (accept = json, method = "GET") =>
    get("/site/missing", { method, headers: { accept, origin: "https://client.test" } })

  test("the default answer has the same body and headers as a reported miss, across clients and formats", async () => {
    const handler = createAppHandler({
      ...OPTIONS(),
      baseURL: "/site/",
      trailingSlash: "redirect",
      routeRules: { "/missing": { cors: { origin: ["https://client.test"] } } },
    })
    const answer = async (accept: string, method: string) => {
      const response = await handler.fetch(miss(accept, method))
      expect(response.status).toBe(404)
      expect(response.headers.get("vary")?.toLowerCase()).toContain("accept")
      expect(response.headers.get("access-control-allow-origin")).toBe("https://client.test")
      return [response.statusText, [...response.headers], await response.text()]
    }
    for (const accept of [json, "text/html", "*/*", "image/webp, text/html;q=0.8", json]) {
      for (const method of ["GET", "HEAD"]) {
        const plain = await answer(accept, method)
        const off = handler.hooks.hook("error", () => {})
        expect(plain).toEqual(await answer(accept, method))
        off()
      }
    }
    expect(await handler.fetch(miss(), { fallthrough: true })).toBeUndefined()
    const redirect = await handler.fetch(get("/site/about/?q=1"))
    expect([redirect.status, redirect.headers.get("location")]).toEqual([308, "/site/about?q=1"])
    const refused = await handler.fetch(get("/site/api/item", { method: "POST" }))
    expect([refused.status, refused.headers.get("allow")]).toEqual([405, "GET, HEAD"])
    expect((await handler.fetch(get("/site/%E0%A4%A"))).status).toBe(400)
  })

  test("an error listener installed during the request sees a fresh error, and its changes stop with it", async () => {
    const handler = createAppHandler(OPTIONS())
    const errors: unknown[] = []
    const listen = handler.hooks.hook("request", async () => {
      await Promise.resolve()
      handler.hooks.hookOnce("error", (error, event, context) => {
        errors.push(error)
        event.response.headers.set("x-phase", context.phase)
        ;(error as Error).message = "Changed"
      })
    })
    for (let n = 0; n < 2; n++) {
      const observed = await handler.fetch(miss())
      expect(observed.headers.get("x-phase")).toBe("render")
      expect(await observed.json()).toEqual({ status: 404, message: "Changed" })
    }
    expect(errors).toHaveLength(2)
    expect(errors[0]).not.toBe(errors[1])
    listen()
    expect(await (await handler.fetch(miss())).text()).toBe('{"status":404,"message":"Not Found"}')
  })

  test("request middleware can catch the miss before the error chain", async () => {
    const handler = createAppHandler({
      ...OPTIONS(),
      ...root({
        middleware: [
          defineMiddleware(async ({ next }) => {
            try {
              return await next()
            } catch (error) {
              return new Response((error as Error).message, { status: 410 })
            }
          }),
        ],
        error: () => new Response("mapped", { status: 418 }),
      }),
    })
    for (const accept of [json, "text/html"]) {
      const response = await handler.fetch(miss(accept))
      expect([response.status, await response.text()]).toEqual([410, "Not Found"])
    }
    const mapped = createAppHandler({
      ...OPTIONS(),
      ...root({ error: (error) => new Response((error as Error).message, { status: 418 }) }),
    })
    expect((await mapped.fetch(miss())).status).toBe(418)
  })

  test("only a logger that writes debug records receives a handled miss", async () => {
    for (const logLevel of ["silent", "info", "debug", "trace"] as const) {
      const records: unknown[] = []
      const handler = createAppHandler({
        ...OPTIONS(),
        server: { logLevel },
        ...withPlugin((server) =>
          server.addLogSink({
            write(record) {
              if (record.err) records.push([record.level, record.fields])
            },
          }),
        ),
      })
      await handler.fetch(miss())
      expect(records).toEqual(
        logLevel === "debug" || logLevel === "trace" ? [["debug", { phase: "render", status: 404 }]] : [],
      )
    }
  })
})

test("a step reads a thenable once and waits for promises of another realm", async () => {
  const calls: string[] = []
  const foreign = runInNewContext("Promise.resolve(undefined)") as Promise<undefined>
  expect(foreign instanceof Promise).toBe(false)
  const result = {
    get then() {
      calls.push("get")
      return function (this: unknown, resolve: (value: undefined) => void) {
        expect(this).toBe(result)
        calls.push("resolve")
        resolve(undefined)
      }
    },
  }

  const seen: string[] = []
  const program = throughPlatform(
    {
      open: [
        opening(seen, "thenable", () => result as unknown as Promise<undefined>),
        opening(seen, "foreign", () => foreign),
        opening(seen, "ready", () => new Response("ok")),
      ],
    },
    () => new Response("failed"),
  )
  const answer = program(get("/"))
  expect(seen).toEqual(["thenable"])
  expect(await (await answer).text()).toBe("ok")
  expect(seen).toEqual(["thenable", "foreign", "ready"])
  expect(calls).toEqual(["get", "resolve"])
})

test("a synchronous failure and a rejection reach one catch, including a throwing then getter", async () => {
  const error = new Error("failed")
  for (const work of [
    () => {
      throw error
    },
    () => Promise.reject(error),
    () =>
      ({
        get then() {
          throw error
        },
      }) as unknown as Promise<undefined>,
  ]) {
    const seen: unknown[] = []

    const answer = throughPlatform({ open: [{ kind: "before", name: "first", run: work }] }, () => new Response("bad"))
    const response = await answer(get("/")).catch((error) => {
      seen.push(error)
      return new Response("caught")
    })
    expect(await response.text()).toBe("caught")
    expect(seen).toEqual([error])
  }
})

test("spans end once before the result or error reaches the caller", async () => {
  const spans: ReadonlySpan[] = []
  const trace = {
    tracer: { processor: { onEnd: (span: ReadonlySpan) => spans.push(span) } },
    span: { spanId: "parent" },
    traceId: "trace",
  } as unknown as TraceState
  expect(await inSpan(trace, "empty", undefined, () => undefined)).toBeUndefined()
  expect(spans.map((span) => span.name)).toEqual(["empty"])
  await expect(
    inSpan(trace, "failed", undefined, () => {
      throw new Error("failed")
    }),
  ).rejects.toThrow("failed")
  expect(spans.map((span) => [span.name, span.endTime >= span.startTime, span.status.code])).toEqual([
    ["empty", true, "unset"],
    ["failed", true, "error"],
  ])
})

test("a thousand request middleware keep their unwind order and the caller's finally precedes the next middleware", async () => {
  const calls: number[] = []
  const handler = createAppHandler({
    ...OPTIONS(),
    ...root({
      middleware: Array.from({ length: 1000 }, (_, i) =>
        defineMiddleware(({ next }) => {
          try {
            return next().then((answer) => {
              calls.push(1000 + i)
              return answer
            })
          } finally {
            calls.push(i)
          }
        }),
      ),
    }),
  })
  expect((await handler.fetch(get("/api/item"))).status).toBe(200)
  expect(calls).toEqual([
    ...Array.from({ length: 1000 }, (_, i) => i),
    ...Array.from({ length: 1000 }, (_, i) => 1999 - i),
  ])
})

test("a local request started in a hook or middleware restores both stores before and after awaiting it", async () => {
  for (const site of ["request", "middleware"]) {
    const own = new AsyncLocalStorage<string>()
    const seen: string[] = []
    const check = (event: HamurEvent, phase: string) => {
      seen.push([phase, event === useEvent(), own.getStore()].join("/"))
    }
    function enter(event: HamurEvent) {
      if (event.url.search) {
        check(event, "inner")
        return
      }
      check(event, "start")
      const other = own.run("nested", () => handler.fetch(get("/api/item?inner")))
      check(event, "returned")
      return Promise.resolve(other).then(() => check(event, "resumed"))
    }
    const handler: ReturnType<typeof createAppHandler> = createAppHandler({
      ...OPTIONS(),
      asyncContext: () => new AsyncLocalStorage<RequestStore>(),
      ...root(
        site === "request"
          ? {
              plugins: [
                (server) => {
                  server.hooks.hook("request", enter)
                },
              ],
            }
          : { middleware: [defineMiddleware(({ event }) => enter(event))] },
      ),
    })
    await own.run("outer", () => handler.fetch(get("/api/item")))
    expect(seen.filter((call) => call.endsWith("/outer"))).toEqual([
      "start/true/outer",
      "returned/true/outer",
      "resumed/true/outer",
    ])
    expect(seen.slice(1, -1)).toHaveLength(2)
    expect(seen.slice(1, -1)).toContain("inner/true/nested")
    expect(own.getStore()).toBeUndefined()
  }
})

test("the handoff precedes afterResponse and after, even for an abort in a synchronous hook", async () => {
  const handler = createAppHandler(OPTIONS())
  const done = Promise.withResolvers<void>()
  const seen: string[] = []
  const controller = new AbortController()
  handler.hooks.hook("request", (event) => {
    after(event, () => {
      seen.push("after/" + eventInternals(event).handedOver)
      done.resolve()
    })
    controller.abort()
  })
  handler.hooks.hook("beforeResponse", (event) => {
    seen.push("before/" + event.request.signal.aborted)
  })
  handler.hooks.hook("afterResponse", (event) => {
    seen.push("hook/" + eventInternals(event).handedOver)
  })
  await handler.fetch(get("/api/item", { signal: controller.signal }))
  await done.promise
  expect(seen).toEqual(["before/true", "hook/true", "after/true"])
})

test("a request middleware can drop the promise of a throwing next and still return its answer", async () => {
  for (const fail of [
    () => {
      throw new Error("sync")
    },
    () => Promise.reject(new Error("async")),
  ]) {
    const handler = createAppHandler({
      ...OPTIONS(),
      ...root({
        middleware: [
          defineMiddleware(({ next }) => {
            void next()
            return new Response("own")
          }),
          defineMiddleware(fail),
        ],
      }),
    })
    expect(await (await handler.fetch(get("/api/item"))).text()).toBe("own")
    await Bun.sleep(0)
  }
})

test("routed middleware matches a rewrite against the target's decoded path", async () => {
  const seen: string[] = []
  const handler = createAppHandler({
    ...OPTIONS(),
    ...root({
      middleware: [
        { route: "/docs/old", handler: defineMiddleware(() => rewrite("/docs/%34%32")) },
        { route: "/docs/old", handler: defineMiddleware(() => void seen.push("old")) },
        { route: "/docs/:id([0-9]+)", handler: defineMiddleware(() => void seen.push("number")) },
        { route: "/docs/42", handler: defineMiddleware(() => void seen.push("42")) },
      ],
    }),
  })
  const response = await handler.fetch(get("/docs/old", { headers: { accept: "text/html" } }))
  expect(response.status).toBe(200)
  expect(seen).toEqual(["number", "42"])
})
for (const path of ["/about?q=1", "/api/item", "/moved", "/_hamur/fn/0123456789abcdef"]) {
  test(`one request and one handoff for ${path}`, async () => {
    const calls: string[] = []
    const fn = defineHandler({
      handler: (input: string) => {
        calls.push("function")
        return input
      },
    })
    const app = createAppHandler({
      ...OPTIONS(),
      ...root({
        middleware: [
          defineMiddleware(async ({ next }) => {
            calls.push("enter")
            const response = await next()
            calls.push("leave")
            return response
          }),
        ],
      }),
      routeRules: { "/moved": { rewrite: "/api/item" } },
      serverFunctions: new Map([
        ["0123456789abcdef", { name: "echo", label: "echo.ts#echo", method: "POST", load: async () => fn }],
      ]),
      adapter: {
        render: async () => {
          calls.push("page")
          return { body: "<p>about</p>" }
        },
      },
      platformSteps: {
        finish: [
          {
            name: "host",
            run: (_, answer) => {
              calls.push("host")
              return answer
            },
          },
        ],
      },
    })
    app.hooks.hook("request", (event) => {
      calls.push("request")
      setCookie(event, "a", "1")
      setCookie(event, "b", "2")
    })
    app.hooks.hook("beforeResponse", (_, response) => {
      calls.push("before")
      response.headers.set("x-before", "yes")
    })
    const post = path.startsWith("/_hamur/")
    const page = path.startsWith("/about")
    for (let i = 0; i < 2; i++) {
      calls.length = 0
      const request = get(
        path,
        post
          ? {
              method: "POST",
              headers: { "content-type": "application/json", origin: "http://localhost" },
              body: '"hello"',
            }
          : undefined,
      )
      const answer = await app.answer(request)
      expect(calls).toEqual([
        "request",
        "enter",
        ...(page ? ["page"] : post ? ["function"] : []),
        "leave",
        "before",
        "host",
      ])
      expect(answer.status).toBe(200)
      expect(answer.headers.get("x-before")).toBe("yes")
      expect(answer.headers.getSetCookie().map((line) => line.split(";")[0])).toEqual(["a=1", "b=2"])
      const text = await answer.text()
      if (page) expect(text).toContain("<p>about</p>")
      else if (post) {
        expect(answer.headers.get("x-hamur-fn")).toBe("value")
        expect(text).toContain("hello")
      } else expect(text).toBe('{"item":1}')
    }
  })
}

test("response hooks see the final defaults and can register work before handoff", async () => {
  const handler = createAppHandler(OPTIONS())
  const order: string[] = []
  const done = Promise.withResolvers<void>()
  handler.hooks.hook("beforeResponse", (event, answer) => {
    order.push(answer.headers.get("x-content-type-options") ?? "missing")
    getRequestId(event)
    onDispose(event, () => {
      order.push("dispose")
    })
    after(event, () => {
      order.push("after")
      done.resolve()
    })
  })
  handler.hooks.hook("afterResponse", () => {
    order.push("hook")
  })
  const answer = await handler.fetch(get("/api/item"))
  expect(answer.headers.has("x-request-id")).toBe(true)
  await done.promise
  expect(order).toEqual(["nosniff", "hook", "dispose", "after"])
})

test("a host that takes over a miss controls disposal and skips response hooks", async () => {
  const order: string[] = []
  const app = createAppHandler({
    ...OPTIONS(),
    platformSteps: {
      finish: [
        {
          name: "host",
          run: (_, response) => {
            order.push("finish")
            return response
          },
        },
      ],
    },
  })
  app.hooks.hook("request", (event) => {
    order.push("request")
    onDispose(event, () => {
      order.push("dispose")
    })
  })
  app.hooks.hook("beforeResponse", () => {
    order.push("before")
  })
  const callbacks: Array<() => void> = []
  const response = await app.fetch(get("/outside"), { fallthrough: true, afterSend: (done) => callbacks.push(done) })
  expect(response).toBeUndefined()
  expect(order).toEqual(["request"])
  expect(callbacks).toHaveLength(1)
  for (const done of callbacks) {
    done()
    done()
  }
  expect(order).toEqual(["request", "dispose"])
})

test("concurrent first requests share plugin setup and get separate events", async () => {
  const release = Promise.withResolvers<void>()
  const entered = Promise.withResolvers<void>()
  let starts = 0
  const app = createAppHandler({
    ...OPTIONS(),
    ...withPlugin(async () => {
      starts++
      entered.resolve()
      await release.promise
    }),
  })
  const events = new Set<HamurEvent>()
  app.hooks.hook("request", (event) => {
    events.add(event)
  })
  const first = app.fetch(get("/api/item"))
  const second = app.fetch(get("/api/item"))
  await entered.promise
  expect(events.size).toBe(0)
  release.resolve()
  for (const response of await Promise.all([first, second])) expect(await response.json()).toEqual({ item: 1 })
  expect(starts).toBe(1)
  expect(events.size).toBe(2)
})

test("an API miss never loads the optional error page", async () => {
  let loads = 0
  const app = served({
    loadErrorPage: async () => {
      loads++
      throw new Error("unexpected page load")
    },
  })
  const response = await app.fetch(get("/api/missing", { headers: { accept: "application/json" } }))
  expect(response.status).toBe(404)
  expect(response.headers.get("content-type")).toContain("application/json")
  expect(loads).toBe(0)
})
