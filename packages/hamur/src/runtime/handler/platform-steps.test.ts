import { expect, test } from "bun:test"
import { gunzipSync } from "node:zlib"
import { rawRoutes, rootPlugins } from "../../../../../tests/utils/route.ts"
import { compressionSteps } from "../../presets/encode.ts"
import { $fetch } from "../../server/fetch.ts"
import type { HamurServer } from "../../server/plugin.ts"
import { createAppHandler } from "../handler.ts"
import { throughPlatform, type PlatformSteps } from "./platform-steps.ts"
import type { Platform } from "./response.ts"

const get = (path = "/", headers: Record<string, string> = {}) => new Request(`http://localhost${path}`, { headers })

test("an open step may replace the request; the finish steps run in order and still have the platform's own", async () => {
  const asked = get("/asked")
  const other = get("/other")
  const seen: unknown[] = []
  const answer = throughPlatform(
    {
      open: [{ name: "replace", kind: "before", run: (ctx) => void (ctx.request = other) }],
      finish: ["first", "second"].map((name) => ({
        name,
        run: ({ native }, response) => (seen.push(name, native === asked), response),
      })),
    },
    (request, platform) => (seen.push(request === other, platform.native === asked), new Response("ok")),
  )
  expect(await answer(asked)).toBeInstanceOf(Response)
  expect(seen).toEqual([true, true, "first", true, "second", true])
})

test("the platform object is handed on as it is while no step replaced the request", async () => {
  const platform: Platform = { address: "203.0.113.7" }
  let given: Platform | undefined
  await throughPlatform({}, (_request, passed) => ((given = passed), new Response("ok")))(get(), platform)
  expect(given).toBe(platform)
})

test("an answer of an open step is sent as it is, and no step reads the answer of a request passed on", async () => {
  let finished = 0
  const steps = (answer?: Response): PlatformSteps => ({
    open: [{ name: "answer", kind: "before", run: () => answer }],
    finish: [{ name: "count", run: (_ctx, response) => (finished++, response) }],
  })
  const own = new Response("own")
  expect(await throughPlatform(steps(own), () => new Response("app"))(get())).toBe(own)
  expect(await throughPlatform(steps(), async () => undefined as unknown as Response)(get())).toBeUndefined()
  expect(finished).toBe(0)
})

test("the health answer goes through the platform steps, and an in-process request goes through none", async () => {
  const inner: unknown[] = []
  const handler = createAppHandler({
    routes: [],
    adapter: { render: async () => ({ body: "" }) },
    rootId: "r",
    server: { health: { path: "/health" } },
    serverRoutes: rawRoutes([
      { name: "item", path: "/item", handler: async () => ({ default: () => ({ item: 1 }) }) },
      {
        name: "outer",
        path: "/outer",
        handler: async () => ({
          default: async () => {
            inner.push(await $fetch("/item", { headers: { "accept-encoding": "gzip" } }))
            return { outer: 1 }
          },
        }),
      },
    ]),
    platformSteps: compressionSteps({ threshold: 0, encodings: ["gzip"] }),
  })
  const response = await handler.fetch(get("/outer", { "accept-encoding": "gzip" }))
  expect(response.headers.get("content-encoding")).toBe("gzip")
  expect(JSON.parse(new TextDecoder().decode(gunzipSync(await response.arrayBuffer())))).toEqual({ outer: 1 })
  expect(inner).toEqual([{ item: 1 }])
  expect((await handler.fetch(get("/health", { "accept-encoding": "gzip" }))).headers.get("content-encoding")).toBe(
    "gzip",
  )
})

test("TRACE and CONNECT are answered 501 before a platform step, a hook, a rule or a route of every method", async () => {
  const seen: string[] = []
  const handler = createAppHandler({
    routes: [],
    adapter: { render: async () => ({ body: "" }) },
    rootId: "r",
    routeRules: { "/**": { headers: { "x-rule": "1" } } },
    serverRoot: rootPlugins([
      {
        load: async () => ({
          default: ({ hooks }: HamurServer) => void hooks.hook("request", () => void seen.push("hook")),
        }),
      },
    ]),
    serverRoutes: rawRoutes([{ name: "any", path: "/any", handler: async () => ({ default: () => "any" }) }]),
    platformSteps: { open: [{ name: "seen", kind: "before", run: () => void seen.push("step") }] },
  })
  for (const method of ["TRACE", "CONNECT"]) {
    const response = await handler.fetch(new Request("http://localhost/any", { method }))
    expect([response.status, await response.text()]).toEqual([501, "Not Implemented"])
    expect([...response.headers.keys()]).toEqual(["content-type"])
  }
  expect(seen).toEqual([])
  expect((await handler.fetch(new Request("http://localhost/any", { method: "PUT" }))).status).toBe(200)
  expect(seen).toEqual(["step", "hook"])
})

test("repeated next calls share one dispatch per request, including while the first call is pending", async () => {
  let runs = 0
  let finishes = 0
  const answer = throughPlatform(
    {
      open: [
        {
          name: "wrap",
          kind: "around",
          async run(_, next) {
            const first = next()
            const second = next()
            const result = await first
            expect(await second).toBe(result)
            expect(await next()).toBe(result)
            return result
          },
        },
      ],
      finish: [
        {
          name: "finish",
          run(_, response) {
            finishes++
            return response
          },
        },
      ],
    },
    async () => new Response(String(++runs)),
  )
  const [a, b] = await Promise.all([answer(get()), answer(get())])
  expect(a).not.toBe(b)
  expect([runs, finishes]).toEqual([2, 2])
})

test("repeating next after a rejection does not retry the handler", async () => {
  let runs = 0
  const failure = new Error("failed")
  const answer = throughPlatform(
    {
      open: [
        {
          name: "wrap",
          kind: "around",
          async run(_, next) {
            expect(await next().catch((error) => error)).toBe(failure)
            return next()
          },
        },
      ],
    },
    () => {
      runs++
      throw failure
    },
  )
  expect(await answer(get()).catch((error) => error)).toBe(failure)
  expect(runs).toBe(1)
})

test("the first next call is shared even if a later step calls back into its wrapper synchronously", async () => {
  let repeat!: () => Promise<Response | undefined>
  let nested: Promise<Response | undefined> | undefined
  let runs = 0
  const answer = throughPlatform(
    {
      open: [
        {
          name: "wrap",
          kind: "around",
          run(_, next) {
            repeat = next
            const first = next()
            expect(nested).toBe(first)
            return first
          },
        },
      ],
    },
    () => {
      if (++runs === 1) nested = repeat()
      return new Response("ok")
    },
  )
  expect(await (await answer(get())).text()).toBe("ok")
  expect(runs).toBe(1)
})

test("without platform steps a sync throw still rejects and default platform objects are request-local", async () => {
  const calls = new Set<Platform>()
  const failure = new Error("failed")
  const answer = throughPlatform({}, (_, platform) => {
    calls.add(platform)
    throw failure
  })
  for (let i = 0; i < 2; i++) expect(await answer(get()).catch((error) => error)).toBe(failure)
  expect(calls.size).toBe(2)
})
