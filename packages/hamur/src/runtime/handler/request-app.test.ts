import { rawRoutes } from "../../../../../tests/utils/route.ts"
import type { HamurEvent } from "../../server/event.ts"
import { expect, test } from "bun:test"
import type { AppContext } from "../../app/app.ts"
import { createAppHandler } from "../handler.ts"

const routes = [{ name: "index", path: "/", children: [], component: async () => ({ default: "page" }) }]

test("plugins can spread, replace and detach request services independently", async () => {
  const apps: AppContext[] = []
  const handler = createAppHandler({
    routes,
    rootId: "app",
    plugins: [
      {
        name: "inspect",
        load: async () => ({
          default(app: AppContext) {
            apps.push(app)
            if (apps.length === 1) app.fetch = undefined
          },
        }),
      },
    ],
    adapter: { render: async () => ({ body: "ok" }) },
  })
  const responses = await Promise.all([1, 2, 3].map(() => handler.fetch(new Request("http://localhost/"))))
  expect(responses.map((response) => response.status)).toEqual([200, 200, 200])
  const [first, second, third] = apps
  expect(first!.fetch).toBeUndefined()
  const copy = { ...second! }
  expect(Object.keys(copy).slice(0, 10)).toEqual([
    "state",
    "hooks",
    "config",
    "modulePayload",
    "cookies",
    "fetch",
    "event",
    "asyncData",
    "head",
    "maskError",
  ])
  for (const key of ["fetch", "state", "asyncData", "cookies", "head", "hooks"] as const) {
    expect(copy[key]).toBeDefined()
    expect(copy[key]).toBe(second![key])
    expect(copy[key]).not.toBe(third![key])
  }
  const { get, set } = copy.state
  set("x", 1)
  expect(get("x")).toBe(1)
  expect(third!.state.has("x")).toBe(false)
  const { raw } = copy.fetch!
  expect((await raw("/")).response.status).toBe(200)
  second!.fetch = third!.fetch
  expect(second!.fetch).toBe(third!.fetch)
})

test("a plugin wraps the app's fetch, shadows it on its own object or freezes a copy", async () => {
  const seen: unknown[] = []
  const own = (async () => "own") as unknown as NonNullable<AppContext["fetch"]>
  const plugin = (app: AppContext) => {
    const before = Object.create(app) as AppContext
    before.fetch = own
    const { fetch } = app
    seen.push(Object.hasOwn(before, "fetch"), fetch !== own, app.fetch === fetch)
    Object.defineProperty(app, "fetch", { value: own })
    seen.push(app.fetch === own)
    app.fetch = fetch
    const after = Object.create(app) as AppContext
    after.fetch = own
    seen.push(app.fetch === fetch, after.fetch === own, Object.keys(app).indexOf("fetch"))
  }
  let described: PropertyDescriptorMap = {}
  const handlerOf = (run: (app: AppContext) => void) =>
    createAppHandler({
      routes,
      rootId: "app",
      plugins: [{ name: "wrap", load: async () => ({ default: run }) }],
      adapter: { render: async () => ({ body: "ok" }) },
    })
  expect((await handlerOf(plugin).fetch(new Request("http://localhost/"))).status).toBe(200)
  expect(seen).toEqual([true, true, true, true, true, true, 5])
  await handlerOf((app) => {
    described = Object.getOwnPropertyDescriptors(app)
    expect(described.fetch).toMatchObject({ writable: true, configurable: true, enumerable: true })
    expect(described.fetch?.value).toBe(app.fetch)
  }).fetch(new Request("http://localhost/"))
  const copy = Object.freeze(Object.defineProperties({}, described)) as AppContext
  expect(copy.fetch).toBe(copy.fetch)
  expect(() => (copy.fetch = own)).toThrow(TypeError)
})

test("a bound fetch forwards the current request only at the call", async () => {
  const seen: string[] = []
  const handler = createAppHandler({
    routes,
    rootId: "app",
    plugins: [
      {
        name: "forward",
        load: async () => ({
          async default(app: AppContext) {
            const { event, fetch } = app
            if (!event || !fetch) throw new Error("missing request")
            event.request = new Request(event.request.url, { headers: { cookie: "version=new" } })
            seen.push(await fetch<string>("/version"))
          },
        }),
      },
    ],
    serverRoutes: rawRoutes([
      {
        name: "version",
        path: "/version",
        method: "GET",
        handler: async () => ({
          default: (event: HamurEvent) => new Response(event.request.headers.get("cookie")),
        }),
      },
    ]),
    adapter: { render: async () => ({ body: "ok" }) },
  })
  const response = await handler.fetch(new Request("http://localhost/", { headers: { cookie: "version=old" } }))
  expect(response.status).toBe(200)
  expect(seen).toEqual(["version=new"])
})
