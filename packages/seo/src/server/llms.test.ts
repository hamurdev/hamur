import { afterAll, beforeEach, expect, mock, test } from "bun:test"
import { createAppHandler } from "../../../hamur/src/runtime/handler.ts"
import { memoryDriver } from "../../../hamur/src/server/storage/drivers/memory.ts"
import { mountStorage, unmountStorage } from "../../../hamur/src/server/storage/index.ts"
import { setTenantResolver } from "../../../hamur/src/server/tenant-source.ts"
import { siteBase } from "../../../hamur/src/shared/site.ts"
import { rawRoutes } from "../../../../tests/utils/route.ts"
import { useSiteConfig, type HamurEvent } from "hamur/server"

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

function app(paths: string[], onRender: () => void = () => {}) {
  setTenantResolver(undefined)
  const page = (path: string) => ({ name: path, path, children: [], component: async () => ({ default: path }) })
  return createAppHandler({
    routes: paths.map(page),
    adapter: {
      render: async () => {
        onRender()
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
const request = (headers?: Record<string, string>) => new Request("http://example.com/llms.txt", { headers })
const paged =
  (paths: string[], ranges: Range[] = []) =>
  (_: HamurEvent, range: Range) => {
    ranges.push(range)
    return {
      total: paths.length,
      entries: paths.slice(range.offset, range.offset + range.limit).map((loc) => ({ loc })),
    }
  }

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

test("a kept /llms.txt asks no sitemap source for rows", async () => {
  const ranges: Range[] = []
  source = paged(["/a", "/b"], ranges)
  const handler = app(["/a", "/b"])
  await (await handler.fetch(request())).text()
  const asked = ranges.length
  await (await handler.fetch(request())).text()
  expect(ranges).toHaveLength(asked)
})

test("every request that waits for a fill whose source fails gets its answer, and nothing is kept", async () => {
  source = () => {
    throw new Error("down")
  }
  const handler = app(["/a"])
  const answers = await Promise.all([handler.fetch(request()), handler.fetch(request())])
  expect(await Promise.all(answers.map(async (answer) => [answer.status, await answer.text()]))).toEqual(
    Array(2).fill([500, "@hamur/seo: sitemap source module 1 failed"]),
  )
  source = paged(["/a"])
  expect((await handler.fetch(request())).status).toBe(200)
})

test("a sitemap source that asks for /llms.txt is refused while the fill waits for it", async () => {
  let inner: number | undefined
  const handler = app(["/a"])
  source = async (event, range) => {
    inner = (await handler.fetch(request({ "x-hamur-sitemap-source": "1" }))).status
    return paged(["/a"])(event, range)
  }
  expect((await handler.fetch(request())).status).toBe(200)
  expect(inner).toBe(508)
})

test("the platform's idle timeout is off for a request that may wait for a fill", async () => {
  source = paged(["/a"])
  const lifted: Request[] = []
  const incoming = request()
  await app(["/a"]).fetch(incoming, { disableTimeout: (native) => void lifted.push(native) })
  expect(lifted).toEqual([incoming])
})
