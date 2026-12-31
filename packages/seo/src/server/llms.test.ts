import { afterAll, beforeEach, expect, mock, test } from "bun:test"
import { AsyncLocalStorage } from "node:async_hooks"
import { createAppHandler } from "../../../hamur/src/runtime/handler.ts"
import { memoryDriver } from "../../../hamur/src/server/storage/drivers/memory.ts"
import { mountStorage, unmountStorage } from "../../../hamur/src/server/storage/index.ts"
import { setTenantResolver } from "../../../hamur/src/server/tenant-source.ts"
import { siteBase } from "../../../hamur/src/shared/site.ts"
import { rawRoutes } from "../../../../tests/utils/route.ts"
import { cacheTag, revalidateTag, useSiteConfig, type HamurEvent } from "hamur/server"

mock.module("#hamur/seo/llms", () => ({
  baseURL: "/",
  trailingSlash: "ignore",
  title: undefined,
  description: undefined,
  exclude: [],
  caseSensitive: true,
}))
mock.module("#hamur/seo/sitemap", () => ({
  alternates: {},
  baseURL: "/",
  chunkSize: 1000,
  paths: [],
  signature: "s",
  sources: [],
  modules: [
    {
      name: "pages",
      load: async () => ({ default: (event: HamurEvent, range: Range) => source(event, range) }),
    },
  ],
}))
interface Range {
  offset: number
  limit: number
}
const ofTenant = (event: HamurEvent): unknown => [{ loc: `/of-${useSiteConfig(event).tenant}` }]
let source: (event: HamurEvent, range: Range) => unknown = ofTenant
const { llmsTxt } = await import("./llms.ts")

beforeEach(() => {
  source = ofTenant
  mountStorage("cache", memoryDriver())
})
afterAll(async () => {
  setTenantResolver(undefined)
  await unmountStorage("cache")
})

test("two tenants of one url and name have an /llms.txt each", async () => {
  const page = (path: string) => ({ name: path, path, children: [], component: async () => ({ default: path }) })
  const handler = createAppHandler({
    routes: [page("/of-a"), page("/of-b")],
    adapter: { render: async () => ({ body: "<p>page</p>" }) },
    rootId: "r",
    runtime: { name: "bun" },
    site: siteBase(
      {
        url: "https://example.com",
        tenants: ["a", "b"].map((id) => ({ id, hosts: [`${id}.com`], url: "https://shop.com", name: "Shop" })),
      },
      "production",
    ),
    siteEnv: {},
    server: { logLevel: "silent" },
    serverRoutes: rawRoutes([{ name: "llms", path: "/llms.txt", handler: async () => ({ default: llmsTxt }) }]),
  } as unknown as Parameters<typeof createAppHandler>[0])
  const listed = async (host: string) =>
    (await (await handler.fetch(new Request(`http://${host}/llms.txt`))).text()).match(/of-[ab]/)?.[0]
  expect([await listed("a.com"), await listed("b.com"), await listed("a.com")]).toEqual(["of-a", "of-b", "of-a"])
})

function app(paths: string[], onRender: () => unknown = () => {}) {
  setTenantResolver(undefined)
  const page = (path: string) => ({ name: path, path, children: [], component: async () => ({ default: path }) })
  return createAppHandler({
    routes: paths.map(page),
    // without it no cached read joins another's fill
    asyncContext: () => new AsyncLocalStorage(),
    adapter: {
      render: async () => {
        await onRender()
        return { body: "<p>page</p>" }
      },
    },
    rootId: "r",
    runtime: { name: "bun" },
    site: siteBase({ url: "https://example.com" }, "production"),
    siteEnv: {},
    server: { logLevel: "silent" },
    serverRoutes: rawRoutes([{ name: "llms", path: "/llms.txt", handler: async () => ({ default: llmsTxt }) }]),
  } as unknown as Parameters<typeof createAppHandler>[0])
}
const request = () => new Request("http://example.com/llms.txt")
const paged =
  (paths: string[]) =>
  (_: HamurEvent, range: Range): unknown => ({
    total: paths.length,
    entries: paths.slice(range.offset, range.offset + range.limit).map((loc) => ({ loc })),
  })

test("the event loop turns between the page renders of one fill", async () => {
  const paths = Array.from({ length: 40 }, (_, index) => `/p${index}`)
  source = paged(paths)
  let turns = 0
  let filling = true
  const tick = () => {
    turns++
    if (filling) setImmediate(tick)
  }
  const seen: number[] = []
  const handler = app(paths, () => seen.push(turns))
  setImmediate(tick)
  const response = await handler.fetch(request())
  filling = false
  expect((await response.text()).match(/- \[/g)).toHaveLength(40)
  expect(new Set(seen).size).toBeGreaterThanOrEqual(5)
})

test("a tag of the list revalidated during a fill still leaves the files kept", async () => {
  source = async (event) => {
    await cacheTag(event, "posts")
    return [{ loc: "/a" }]
  }
  const started = Promise.withResolvers<void>()
  const saved = Promise.withResolvers<void>()
  let renders = 0
  const handler = app(["/a"], () => {
    renders++
    started.resolve()
    return saved.promise
  })
  const first = handler.fetch(request())
  await started.promise
  await revalidateTag("posts")
  saved.resolve()
  await (await first).text()
  const filled = renders
  expect(await (await handler.fetch(request())).text()).toContain("https://example.com/a")
  expect(renders).toBe(filled)
})

test("the platform's idle timeout is off for a request that may wait for a fill", async () => {
  source = paged(["/a"])
  const lifted: Request[] = []
  const incoming = request()
  await app(["/a"]).fetch(incoming, { disableTimeout: (native) => void lifted.push(native) })
  expect(lifted).toEqual([incoming])
})
