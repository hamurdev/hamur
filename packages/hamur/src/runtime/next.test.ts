import { expect, test } from "bun:test"
import { AsyncLocalStorage } from "node:async_hooks"
import { rawRoutes } from "../../../../tests/utils/route.ts"
import { redirect, rewrite } from "../app/redirect.ts"
import { defineMiddleware } from "../app/server-function.ts"
import { noStore, setAnswerTags } from "../server/cache.ts"
import { useEvent, type RequestStore } from "../server/context.ts"
import { setCookie } from "../server/cookie.ts"
import type { HamurEvent } from "../server/event.ts"
import { eventHandler } from "../server/handler.ts"
import { useSession } from "../server/session.ts"
import { memoryDriver } from "../server/storage/drivers/memory.ts"
import { mountStorage, unmountStorage } from "../server/storage/index.ts"
import { defineHandler } from "./function.ts"
import { createAppHandler } from "./handler.ts"
import type { ServerDefinition } from "./server-root.ts"

const shared = {
  "cache-control": "public, max-age=60",
  "cdn-cache-control": "max-age=120",
  "surrogate-control": "max-age=120",
  "x-accel-expires": "120",
  "cache-tag": "item",
  "netlify-cache-tag": "item",
  "vercel-cache-tag": "item",
  "surrogate-key": "item",
  "x-edge-life": "60",
}
function expectPrivate(response: Response) {
  expect(response.headers.get("cache-control")).toBe("private, no-store")
  for (const name of Object.keys(shared)) {
    if (name !== "cache-control") expect(response.headers.has(name)).toBe(false)
  }
}

function serve(middleware: ServerDefinition["middleware"], handler: (event: HamurEvent) => unknown) {
  return createAppHandler({
    rootId: "app",
    routes: [],
    adapter: { render: async () => ({ body: "" }) },
    cdnCacheHeader: "x-edge-life",
    cdnTagHeader: "cache-tag",
    writeLine: () => {},
    serverRoot: [{ door: "server/index.ts", server: { middleware } }],
    routeRules: { "/**": { headers: shared } },
    serverRoutes: rawRoutes([
      { name: "item", path: "/item", handler: async () => ({ default: eventHandler(handler) }) },
    ]),
  })
}

const request = () => new Request("http://localhost/item")
for (const kind of ["synchronous", "after await", "rewrite", "nested", "throw", "page"]) {
  test(`a replacement with a cookie is private (${kind})`, async () => {
    const written = Promise.withResolvers<void>()
    const finished = Promise.withResolvers<void>()
    const cancelled = Promise.withResolvers<void>()
    const setFields = (event: HamurEvent) => {
      event.response.headers.set("x-result", "route")
      setCookie(event, "result", "route")
      written.resolve()
    }
    const route = (event: HamurEvent) => {
      setFields(event)
      if (kind === "throw") throw new Error("route failed")
      return new Response(
        new ReadableStream({
          cancel() {
            cancelled.resolve()
          },
        }),
      )
    }
    const outer = defineMiddleware(async ({ event, next }) => {
      const result = await next()
      event.response.headers.set("x-outer", "after")
      return result
    })
    const choose = defineMiddleware(async ({ event, next }) => {
      event.response.headers.set("x-before", "yes")
      void next().then(
        () => finished.resolve(),
        () => finished.resolve(),
      )
      await written.promise
      event.response.headers.set("x-after", "yes")
      return new Response("chosen")
    })
    const inner = defineMiddleware(async ({ event, next }) => {
      event.response.headers.set("x-inner", "yes")
      return next()
    })
    const app = createAppHandler({
      rootId: "app",
      buildId: "b",
      asyncContext: () => new AsyncLocalStorage<RequestStore>(),
      routes: [{ name: "page", path: "/page", children: [], component: async () => ({ default: "page" }) }],
      adapter: {
        render: async () => {
          setFields(useEvent())
          return { body: "page" }
        },
      },
      writeLine: () => {},
      serverRoot: [
        {
          door: "server/index.ts",
          server: {
            middleware: [
              outer,
              choose,
              ...(kind === "nested" ? [inner] : []),
              ...(kind === "rewrite" ? [defineMiddleware(() => rewrite("/item"))] : []),
            ],
          },
        },
      ],
      routeRules: { "/**": { headers: { "cache-control": "public, max-age=60" } } },
      serverRoutes: rawRoutes([
        {
          name: "item",
          path: "/item",
          handler: async () => ({
            default: eventHandler(
              kind === "after await"
                ? async (event) => {
                    await Promise.resolve()
                    return route(event)
                  }
                : route,
            ),
          }),
        },
      ]),
    })
    const path = kind === "page" ? "/page" : kind === "rewrite" ? "/from" : "/item"
    const response = await app.fetch(new Request("http://localhost" + path))
    await finished.promise
    if (kind !== "page" && kind !== "throw") await cancelled.promise
    expect(response.status).toBe(200)
    expect(await response.text()).toBe("chosen")
    expectPrivate(response)
    expect(response.headers.get("x-before")).toBe("yes")
    expect(response.headers.get("x-after")).toBe("yes")
    expect(response.headers.get("x-outer")).toBe("after")
    expect(response.headers.getSetCookie()).toHaveLength(1)
    expect(response.headers.has("x-result")).toBe(true)
    expect(response.headers.has("x-inner")).toBe(kind === "nested")
  })
}
for (const kind of [
  "signed",
  "event",
  "response",
  "hook",
  "hook removes cookie",
  "object",
  "string",
  "error",
  "redirect",
  "rewrite",
  "no-store",
  "replacement",
  "wrapped",
  "adopted",
  "implicit",
  "short",
]) {
  test(`cache headers when middleware selects ${kind}`, async () => {
    let calls = 0
    const kept = kind === "adopted" || kind === "wrapped" || kind === "implicit"
    const step = defineMiddleware(async ({ event, next }) => {
      if (kind === "short") return new Response("short", { headers: { "set-cookie": "a=1" } })
      const result = await next()
      if (!(result instanceof Response)) throw new Error("expected a response")
      event.response.headers.set("x-after", "yes")
      if (kind === "adopted") return result
      if (kind === "implicit") return
      if (kind === "wrapped") return new Response(result.body, result)
      if (kind === "error") throw new Error("stopped")
      if (kind === "redirect") throw redirect("/other")
      if (kind === "rewrite") throw rewrite("/item?again")
      if (kind === "string") return "string"
      if (kind === "object") return { chosen: true }
      return new Response("chosen", { headers: kind === "response" ? { "set-cookie": "r=1" } : shared })
    })
    const app = serve([step], (event) => {
      calls++
      if (kind === "signed") setCookie(event, "item", "one", { signed: crypto.randomUUID() })
      else if (!["hook", "replacement", "response", "no-store"].includes(kind)) setCookie(event, "item", "one")
      if (kind === "no-store") noStore(event)
      if (kind === "string") event.response.status = 201
      event.response.headers.set("x-result", "yes")
      return "item"
    })
    if (kind === "hook" || kind === "event" || kind === "hook removes cookie")
      app.hooks.hook("beforeResponse", (_event, response) => {
        for (const [name, value] of Object.entries(shared)) response.headers.set(name, value)
        if (kind === "hook removes cookie") response.headers.delete("set-cookie")
        if (kind === "hook") response.headers.append("set-cookie", "late=1")
      })
    const response = await app.fetch(request())
    const body = await response.text()
    expect(calls).toBe(kind === "short" ? 0 : kind === "rewrite" ? 2 : 1)
    if (kept) expect(body).toBe("item")
    if (kind === "object") expect(JSON.parse(body)).toEqual({ chosen: true })
    if (kind === "string") expect(response.status).toBe(201)
    if (kind === "error") expect(response.status).toBe(500)
    if (kind === "redirect") expect(response.headers.get("location")).toContain("/other")
    if (kind !== "error" && kind !== "short") expect(response.headers.get("x-after")).toBe("yes")
    if (kind === "replacement" || kept || kind === "short") {
      expect(response.headers.get("cache-control")).toBe(shared["cache-control"])
      expect(response.headers.has("set-cookie")).toBe(kind !== "replacement")
    } else if (kind === "no-store") {
      expect(response.headers.get("cache-control")).toBe("private, no-store")
      expect(response.headers.has("cache-tag")).toBe(false)
      expect(response.headers.get("surrogate-key")).toBe("item")
    } else {
      expect(response.headers.has("set-cookie")).toBe(kind !== "hook removes cookie")
      expectPrivate(response)
    }
  })
}

for (const kind of ["answer", "redirect", "rewrite", "error"]) {
  test(`middleware selecting ${kind} while next is pending stays private without a cookie`, async () => {
    const started = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    let finished: Promise<unknown> | undefined
    const step = defineMiddleware(async ({ next }) => {
      finished = next()
      await started.promise
      if (kind === "redirect") throw redirect("/other")
      if (kind === "rewrite") throw rewrite("/item?again")
      if (kind === "error") throw new Error("stopped")
      return new Response("selected", { headers: shared })
    })
    const app = serve([step], async (event) => {
      if (event.url.search) return "rewritten"
      setAnswerTags(event, ["item"])
      started.resolve()
      await release.promise
      return "done"
    })
    app.hooks.hook("beforeResponse", (_event, response) => {
      for (const [name, value] of Object.entries(shared)) response.headers.set(name, value)
    })
    const response = await app.fetch(request())
    release.resolve()
    await finished
    expect(response.headers.has("set-cookie")).toBe(false)
    expectPrivate(response)
    await response.text()
  })
}

for (const kind of ["route", "page", "function"]) {
  for (const choice of ["pending", "signed cookie", "settled without a cookie"]) {
    test(`a ${kind} cache with a middleware replacement (${choice})`, async () => {
      mountStorage("cache", memoryDriver())
      try {
        let calls = 0
        const release = Promise.withResolvers<void>()
        const pending: Promise<unknown>[] = []
        const step = defineMiddleware(async ({ event, next }) => {
          if (choice === "pending") pending.push(next())
          else await next()
          if (choice === "signed cookie") setCookie(event, "item", "one", { signed: crypto.randomUUID() })
          return ++calls
        })
        const fn = defineHandler({
          method: "GET",
          cache: kind === "function" ? { maxAge: 60 } : undefined,
          middleware: [step],
          handler: async () => {
            if (choice === "pending") await release.promise
            return 0
          },
        })
        const server = createAppHandler({
          rootId: "app",
          asyncContext: () => new AsyncLocalStorage<RequestStore>(),
          routes: [{ name: "page", path: "/page", children: [], component: async () => ({ default: "page" }) }],
          adapter: { render: async () => ({ body: String(await fn(undefined, { event: useEvent() })) }) },
          serverRoutes: rawRoutes([
            {
              name: "route",
              path: "/route",
              handler: async () => ({ default: eventHandler((event) => fn(undefined, { event })) }),
            },
          ]),
          serverFunctions: new Map([
            ["item", { name: "item", label: "item.ts#item", method: fn.method, load: async () => fn }],
          ]),
          routeRules: { "/**": { cache: { maxAge: 60 }, headers: shared } },
          cdnTagHeader: "cache-tag",
          cdnCacheHeader: "x-edge-life",
        })
        const path = kind === "function" ? "/_hamur/fn/item" : "/" + kind
        const get = () => server.fetch(new Request("http://localhost" + path))
        const first = await get()
        await first.text()
        const second = await get()
        await second.text()
        release.resolve()
        await Promise.all(pending)
        const cacheable = choice === "settled without a cookie"
        expect(calls).toBe(cacheable ? 1 : 2)
        for (const answer of [first, second]) {
          expect(answer.status).toBe(200)
          expect(answer.headers.has("set-cookie")).toBe(choice === "signed cookie")
          if (cacheable) expect(answer.headers.get("cache-control")).toBe(shared["cache-control"])
          else expectPrivate(answer)
        }
      } finally {
        unmountStorage("cache")
      }
    })
  }
}

for (const storage of [undefined, "session-test"])
  for (const writer of ["middleware", "handler", "awaited handler"]) {
    test(`one ${storage ? "stored" : "cookie"} session, updated by the ${writer} while next runs`, async () => {
      if (storage) mountStorage(storage, memoryDriver())
      try {
        const options = { password: crypto.randomUUID(), name: "item", storage, maxAge: 100 }
        const ready = Promise.withResolvers<void>()
        const done = Promise.withResolvers<void>()
        const release = Promise.withResolvers<void>()
        let first: unknown
        let same = false
        let finished: Promise<unknown> | undefined
        const app = createAppHandler({
          server: { asyncContext: false },
          rootId: "app",
          routes: [],
          adapter: { render: async () => ({ body: "" }) },
          serverRoot: [
            {
              door: "server/index.ts",
              server: {
                middleware: [
                  defineMiddleware(async ({ event, next }) => {
                    const session = await useSession(event, options)
                    first = session
                    finished = next()
                    await ready.promise
                    if (writer === "awaited handler") {
                      release.resolve()
                      await finished
                    }
                    if (writer === "middleware") {
                      await session.update({ count: 1 })
                      done.resolve()
                    }
                    await done.promise
                    return new Response("chosen")
                  }),
                ],
              },
            },
          ],
          serverRoutes: rawRoutes([
            {
              name: "item",
              path: "/item",
              handler: async () => ({
                default: eventHandler(async (event) => {
                  const session = await useSession(event, options)
                  same = first === session
                  ready.resolve()
                  if (writer !== "middleware") {
                    await session.update({ count: 1 })
                    done.resolve()
                  }
                  await release.promise
                  return "item"
                }),
              }),
            },
          ]),
        })
        const response = await app.fetch(new Request("http://localhost/item"))
        release.resolve()
        await finished
        expect(await response.text()).toBe("chosen")
        expect(same).toBe(true)
        expect(response.headers.has("set-cookie")).toBe(true)
        expectPrivate(response)
      } finally {
        if (storage) unmountStorage(storage)
      }
    })
  }

test("a rewrite that replaces a pending result runs its target on each request", async () => {
  mountStorage("cache", memoryDriver())
  try {
    let calls = 0
    const release = Promise.withResolvers<void>()
    const pending: Promise<unknown>[] = []
    const step = defineMiddleware(({ next }) => {
      pending.push(next())
      return rewrite("/target")
    })
    const app = createAppHandler({
      rootId: "app",
      routes: [],
      adapter: { render: async () => ({ body: "" }) },
      serverRoot: [{ door: "server/index.ts", server: { middleware: [step] } }],
      cdnCacheHeader: "x-edge-life",
      routeRules: { "/target": { swr: 60, headers: shared } },
      serverRoutes: rawRoutes([
        {
          name: "item",
          path: "/item",
          handler: async () => ({
            default: eventHandler(async () => {
              await release.promise
              return "item"
            }),
          }),
        },
        { name: "target", path: "/target", handler: async () => ({ default: eventHandler(() => String(++calls)) }) },
      ]),
    })
    for (const n of [1, 2]) {
      const result = await app.fetch(request())
      expect(await result.text()).toBe(String(n))
      expectPrivate(result)
    }
    release.resolve()
    await Promise.all(pending)
  } finally {
    unmountStorage("cache")
  }
})

for (const kind of ["wrapped", "same", "other", "empty", "no cookie"]) {
  test(`function middleware returning ${kind} after next`, async () => {
    const step = defineMiddleware(async ({ next }) => {
      const result = await next()
      if (!(result instanceof Response)) throw new Error("expected a response")
      if (kind === "wrapped") return new Response(result.body, result)
      if (kind === "same") return result
      return new Response(kind === "empty" ? null : "other")
    })
    const fn = defineHandler({
      method: "GET",
      middleware: [step],
      handler: (_input: unknown, { event }) => {
        if (kind !== "no cookie") setCookie(event, "item", "one")
        return new Response(kind === "empty" ? null : "item")
      },
    })
    const app = serve([], (event) => fn(undefined, { event }))
    const response = await app.fetch(request())
    const kept = kind === "same" || kind === "wrapped"
    expect(await response.text()).toBe(kept ? "item" : kind === "empty" ? "" : "other")
    expect(response.headers.has("set-cookie")).toBe(kind !== "no cookie")
    if (kept || kind === "no cookie") expect(response.headers.get("cache-control")).toBe(shared["cache-control"])
    else expectPrivate(response)
  })
}

for (const phase of ["lookup", "render"]) {
  test(`a fallback during ${phase} preserves the route fill for waiting and later requests`, async () => {
    const lookup = Promise.withResolvers<void>()
    const read = Promise.withResolvers<void>()
    const started = Promise.withResolvers<void>()
    const waiting = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const fallback = Promise.withResolvers<Response>()
    const memory = memoryDriver()
    let reads = 0
    let renders = 0
    mountStorage("cache:handlers", {
      ...memory,
      async getItem(key) {
        if (++reads === 1) {
          lookup.resolve()
          await read.promise
        } else if (reads === 2) waiting.resolve()
        return memory.getItem(key)
      },
    })
    try {
      let first: Promise<unknown> | undefined
      const step = defineMiddleware(({ next }) => {
        if (first) return next()
        first = next()
        return Promise.race([first, fallback.promise])
      })
      const app = createAppHandler({
        rootId: "app",
        routes: [],
        adapter: { render: async () => ({ body: "" }) },
        serverRoot: [{ door: "server/index.ts", server: { middleware: [step] } }],
        routeRules: { "/item": { cache: { maxAge: 60 } } },
        serverRoutes: rawRoutes([
          {
            name: "item",
            path: "/item",
            handler: async () => ({
              default: eventHandler(async () => {
                const count = ++renders
                started.resolve()
                await release.promise
                return String(count)
              }),
            }),
          },
        ]),
      })
      const outer = app.fetch(request())
      await lookup.promise
      if (phase === "render") {
        read.resolve()
        await started.promise
      }
      fallback.resolve(new Response("fallback"))
      const selected = await outer
      expectPrivate(selected)
      expect(await selected.text()).toBe("fallback")
      read.resolve()
      await started.promise
      const joined = app.fetch(request())
      await waiting.promise
      release.resolve()
      await first
      expect(await (await joined).text()).toBe("1")
      expect(await (await app.fetch(request())).text()).toBe("1")
      expect(renders).toBe(1)
    } finally {
      read.resolve()
      release.resolve()
      await unmountStorage("cache:handlers")
    }
  })
}

for (const level of ["request", "function"]) {
  for (const action of ["pass", "rethrow", "replace"]) {
    test(`${level} middleware can ${action} a rejection from next`, async () => {
      const started = Promise.withResolvers<void>()
      const release = Promise.withResolvers<void>()
      const step = defineMiddleware(({ next }) => {
        if (action === "pass") return next()
        return next().catch((reason) => {
          if (action === "replace") throw redirect("/other")
          throw reason
        })
      })
      const handler = async (event: HamurEvent) => {
        setCookie(event, "item", "one")
        started.resolve()
        await release.promise
        if (level === "request") throw new Error("stopped")
        throw redirect("/")
      }
      const fn = defineHandler({
        method: "GET",
        middleware: [step],
        handler: (_input: unknown, { event }) => handler(event),
      })
      const app =
        level === "request"
          ? serve([step, defineMiddleware(({ event }) => handler(event))], () => "unused")
          : serve([], (event) => fn(undefined, { event }))
      const answer = app.fetch(request())
      await started.promise
      release.resolve()
      const response = await answer
      expect(response.headers.has("set-cookie")).toBe(true)
      if (level === "request" && action !== "replace") expect(response.status).toBe(500)
      else expect(response.headers.get("location")).toBe(action === "replace" ? "/other" : "/")
      if (action === "replace") expectPrivate(response)
      else expect(response.headers.get("cache-control")).toBe(shared["cache-control"])
    })
  }
}
