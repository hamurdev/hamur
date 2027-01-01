import { afterEach, expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { symlink, unlink, writeFile } from "node:fs/promises"
import { createDevAssets } from "./assets.ts"
import { writeDevBunfig } from "./bunfig.ts"
import type { DevSocketData } from "./ssr.ts"
import { join } from "node:path"
import { createApp, type FakeApp } from "../../../../tests/utils/app.ts"
import type { RenderContext } from "../adapter/types.ts"
import { markIsland, renderIsland } from "../app/island.ts"
import { createContext, type Manifest } from "../build/context.ts"
import { createAppHandler } from "../runtime/handler.ts"
import { taskRootId } from "../build/tasks.ts"
import { cloudflareKV } from "../storage/index.ts"
import { createGenerationWork, createSsrWorkers, devtoolsPush } from "./ssr.ts"

const apps: FakeApp[] = []
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.cleanup()))
})

const TASK = `import { defineTask } from "hamur/server";\nexport default defineTask({ run: () => 1 });\n`

test("hamur dev hands the SSR process the schedules only with devServer.tasks: true", async () => {
  const listenCall = async (tasks?: boolean) => {
    const app = await createApp({
      "app/pages/index.ts": `export default () => "page";`,
      "server/tasks/report.ts": TASK,
    })
    apps.push(app)
    const hamur = await createContext({
      rootDir: app.root,
      dev: true,
      overrides: {
        scheduledTasks: { "0 9 * * MON": "report" },
        ...(tasks === undefined ? {} : { devServer: { tasks } }),
      },
    })
    createSsrWorkers(hamur, join(app.root, ".hamur/dev"))
    const source = await hamur.vfs.source("#hamur/dev-server-entry", "server")
    return source.slice(source.indexOf("\nlisten(")).trim()
  }
  expect(await listenCall()).toEndWith("});")
  expect(await listenCall(false)).toEndWith("});")
  expect(await listenCall(true)).toEndWith(`}, [{"cron":"0 9 * * MON","schedule":"0 9 * * 1","tasks":["report"]}]);`)
})

test("the dev entry serves the task endpoints with x-hamur-root, hands listen tasks.runOnStart, and names a Workers binding a mount reads", async () => {
  const app = await createApp({ "app/pages/index.ts": `export default () => "page";`, "server/tasks/report.ts": TASK })
  apps.push(app)
  const hamur = await createContext({
    rootDir: app.root,
    dev: true,
    overrides: {
      scheduledTasks: { "0 9 * * MON": "report" },
      tasks: { runOnStart: ["report"] },
      storage: { cache: cloudflareKV({ binding: "CACHE" }) },
    },
  })
  createSsrWorkers(hamur, join(app.root, ".hamur/dev"))
  const source = await hamur.vfs.source("#hamur/dev-server-entry", "server")
  expect(source).toContain(
    `taskEndpoint: {"dev":{"root":"${taskRootId(app.root)}","scheduledTasks":[{"cron":"0 9 * * MON","tasks":["report"]}]}}`,
  )
  expect(source.trim()).toEndWith(`}, [], ["report"]);`)
  expect(source).toContain(
    `mountStorage("cache", storageDriver0({"binding":"CACHE"}, () => outsideWorker("storage \\"cache\\" uses the cloudflare-kv binding \\"CACHE\\"")));`,
  )
})

test("a devtools push is sent once by the serving generation; a retired one, a bad name or data that is not JSON sends nothing", () => {
  const push = { devtools: { event: "devtools:storage", data: { mount: "data", key: "a", op: "set" } } }
  expect(devtoolsPush(push, false)).toBe(
    '{"type":"custom","event":"devtools:storage","data":{"mount":"data","key":"a","op":"set"}}',
  )
  expect(devtoolsPush(push, true)).toBeUndefined()
  expect(devtoolsPush({ devtools: { event: "Bad Name", data: {} } }, false)).toBeUndefined()
  expect(devtoolsPush({ devtools: { event: "devtools:storage", data: 1n } }, false)).toBeUndefined()
})

test("a generation folder that cannot be removed is a debug line, and settled() waits for work tracked while it waits", async () => {
  const flush = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve()
  }
  const lines: string[] = []
  const removal = Promise.withResolvers<void>()
  const work = createGenerationWork(
    () => removal.promise,
    (line) => lines.push(line),
  )
  const removed = work.remove("/app/.hamur/dev/server/1")
  const build = Promise.withResolvers<void>()
  void work.track(build.promise)
  let settled = false
  const all = work.settled().then(() => (settled = true))

  removal.reject(Object.assign(new Error("EPERM: operation not permitted"), { code: "EPERM" }))
  expect(await removed).toBeUndefined()
  expect(lines).toEqual(["Could not remove /app/.hamur/dev/server/1: EPERM: operation not permitted"])

  const late = Promise.withResolvers<void>()
  void work.track(late.promise)
  build.resolve()
  await flush()
  expect(settled).toBe(false)

  late.reject(new Error("build failed"))
  await all
  expect(settled).toBe(true)
})

test("the dev entry registers the route paths that matchRoute and resolveRoute read, as the production entry does", async () => {
  const app = await createApp({
    "app/pages/index.ts": `export default () => "home";`,
    "app/pages/about.ts": `export default () => "about";`,
  })
  apps.push(app)
  const hamur = await createContext({ rootDir: app.root, dev: true })
  createSsrWorkers(hamur, join(app.root, ".hamur/dev"))
  const source = await hamur.vfs.source("#hamur/dev-server-entry", "server")
  expect(source).toContain(`import "#hamur/route-paths";`)
  const paths = await hamur.vfs.source("#hamur/route-paths", "server")
  expect(paths).toContain(`"name":"about","path":"/about"`)
})

test("the dev entry gets the pages with entries once one has dynamicParams = false, and the browser's record is marked", async () => {
  const app = await createApp({
    "app/pages/index.ts": `export default () => "home";`,
    "app/pages/[shop].ts": `import { listShops } from "#server";\nexport const entries = listShops;\nexport default () => "shop";`,
    "app/pages/[shop]/[item].ts": `export const entries = [{ item: "1" }];\nexport const meta = { dynamicParams: false };\nexport default () => "item";`,
    "server/shops.ts": `import { defineHandler } from "hamur/server";\nexport const listShops = defineHandler({ method: "GET", handler: () => [{ shop: "x" }] });`,
    "server/index.ts": `export { listShops } from "./shops.ts";\n`,
  })
  apps.push(app)
  const hamur = await createContext({ rootDir: app.root, dev: true })
  createSsrWorkers(hamur, join(app.root, ".hamur/dev"))
  const source = await hamur.vfs.source("#hamur/dev-server-entry", "server")
  expect(JSON.parse(/fixedRoutes: (\[.*\]),?$/m.exec(source)![1]!)).toEqual([
    { name: "shop", path: "/:shop", file: "app/pages/[shop].ts", readNames: [] },
    {
      name: "shop-item",
      path: "/:shop/:item",
      file: "app/pages/[shop]/[item].ts",
      readNames: [],
      list: [{ item: "1" }],
      fixed: true,
      above: "shop",
    },
  ])
  expect(await hamur.vfs.source("#hamur/routes", "client")).toContain("fixedParams: true")

  const production = await createContext({ rootDir: app.root, dev: false })
  createSsrWorkers(production, join(app.root, ".hamur/task"))
  expect(await production.vfs.source("#hamur/dev-server-entry", "server")).toContain("fixedRoutes: [")
  expect(await production.vfs.source("#hamur/fixed-params", "server")).toContain("__HAMUR_FIXED_PARAMS__")
})

test("a fully hydrated page renders an island of a library folder with the manifest the dev entry gives the handler", async () => {
  const app = await createApp({ "app/pages/index.ts": `export default () => "home";` })
  apps.push(app)
  const hamur = await createContext({ rootDir: app.root, dev: true })
  createSsrWorkers(hamur, join(app.root, ".hamur/dev"))
  const manifestOf = async (): Promise<Manifest | undefined> => {
    const found = /^\s*manifest: (\{.*\}),?$/m.exec(await hamur.vfs.source("#hamur/dev-server-entry", "server"))
    return found ? (JSON.parse(found[1]!) as Manifest) : undefined
  }
  expect(await manifestOf()).toBeUndefined()

  const file = join(app.root, "app/islands/vue/Counter.vue")
  hamur.islands = [{ name: "vue/Counter", key: "islands/vue/Counter", file, library: "vue" }]
  const manifest = await manifestOf()
  const Counter = markIsland(() => "", "islands/vue/Counter", "vue", {
    renderComponent: async () => ({ html: "<b>Vue 1</b>" }),
  })
  const handler = createAppHandler({
    routes: [{ name: "index", path: "/", children: [], component: async () => ({ default: "home" }) }],
    adapter: {
      renderComponent: async () => ({ html: "" }),
      render: async (ctx: RenderContext) => ({
        body: `<main>${await renderIsland(ctx.app, ":r0:", Counter, { start: 1 }).html}</main>`,
      }),
    },
    adapterName: "react",
    rootId: "r",
    dev: true,
    ...(manifest ? { manifest } : {}),
  })
  const answer = await handler.fetch(new Request("http://localhost/", { headers: { accept: "text/html" } }))
  expect(answer.status).toBe(200)
  expect(await answer.text()).toContain("<main><b>Vue 1</b></main>")
})

test("a retired worker drains both kinds of cancellation before its last socket closes", async () => {
  const app = await createApp({
    "app/pages/index.ts": 'export default () => "home"',
    "server/index.ts": 'export { socket, pending, stream } from "./routes.ts"',
    "server/routes.ts": `import { defineHandler } from "hamur/server"
export const socket = defineHandler({ route: "/socket", websocket: { message() {} } })
export const pending = defineHandler({ route: "/pending", raw: true, method: "GET", handler: () => new Promise(() => {}) })
export const stream = defineHandler({ route: "/stream", raw: true, method: "GET", handler: () => new Response(new ReadableStream({
  start(controller) { controller.enqueue(new Uint8Array([42])) }
})) })`,
  })
  apps.push(app)
  const hamur = await createContext({ rootDir: app.root, dev: true })
  const dir = join(app.root, ".hamur/dev")
  await writeDevBunfig(app.root, dir)
  const workers = createSsrWorkers(hamur, dir)
  try {
    expect(await workers.rebuild()).toBe(true)
    let data!: DevSocketData
    await workers.fetch(new Request("http://localhost/socket", { headers: { upgrade: "websocket" } }), "", (socket) => {
      data = socket
      return true
    })
    const socket = { data, send() {}, close() {} }
    workers.websocket.open(socket)
    const { generation } = data
    const abort = new AbortController()
    const pending = workers.fetch(new Request("http://localhost/pending", { signal: abort.signal }), "")
    const response = await workers.fetch(new Request("http://localhost/stream"), "")
    const reader = response!.body!.getReader()
    expect((await reader.read()).value).toEqual(new Uint8Array([42]))
    expect(await workers.rebuild()).toBe(true)
    expect(generation.retired).toBe(true)
    expect(generation.pending.size).toBe(1)
    abort.abort()
    expect((await pending)?.status).toBe(499)
    expect(generation.pending.size).toBe(0)
    expect(generation.bodies.size).toBe(1)
    await reader.cancel()
    expect(generation.bodies.size).toBe(0)
    expect(generation.ended).toBeUndefined()
    workers.websocket.close(socket, 1000, "")
    expect(generation.ended).toBeDefined()
    await generation.ended
    expect(generation.exited).toBe(true)
    expect(existsSync(generation.outdir)).toBe(false)
  } finally {
    await workers.close()
    await hamur.hooks.callHook("close")
  }
}, 30000)

test("the dev worker serves public files for a relative proxy and a rewrite under the app base", async () => {
  const app = await createApp({
    "app/pages/index.ts": 'export default () => "home"',
    "public/x/file.txt": "from public",
  })
  apps.push(app)
  const hamur = await createContext({
    rootDir: app.root,
    dev: true,
    overrides: {
      app: { baseURL: "/docs/" },
      routeRules: { "/p/**": { proxy: "/docs/x/**" }, "/r/**": { rewrite: "/x/**" } },
    },
  })
  const dir = join(app.root, ".hamur/dev")
  await writeDevBunfig(app.root, dir)
  const workers = createSsrWorkers(hamur, dir)
  try {
    expect(await workers.rebuild()).toBe(true)
    const answers = []
    for (const path of ["p", "r"]) {
      const answer = await workers.fetch(new Request("http://localhost/docs/" + path + "/file.txt"), "")
      answers.push([answer?.status, await answer?.text()])
    }
    expect(answers).toEqual([
      [200, "from public"],
      [200, "from public"],
    ])
  } finally {
    await workers.close()
    await hamur.hooks.callHook("close")
  }
}, 30000)

test("the dev worker reads public files and imports without a listening server", async () => {
  const app = await createApp({
    "app/pages/index.ts": 'export default () => "home"',
    "public/hello world.txt": "public",
    "server/mono.woff2": "font",
    "/read": `import { readAsset } from "hamur/server"
      import font from "../mono.woff2"
      export default async () => Response.json(await Promise.all(
        [font, "/docs/hello%20world.txt?q=1", "/docs/missing.txt"].map(async path => {
          const response = await readAsset(path)
          return response.ok ? response.text() : response.status
        })
      ))`,
  })
  apps.push(app)
  const hamur = await createContext({ rootDir: app.root, dev: true, overrides: { app: { baseURL: "/docs/" } } })
  const dir = join(app.root, ".hamur/dev")
  await writeDevBunfig(app.root, dir)
  const assets = createDevAssets(hamur)
  const workers = createSsrWorkers(hamur, dir, [assets.serverPlugin], undefined, undefined, assets)
  try {
    expect(await workers.rebuild()).toBe(true)
    const result = await workers.fetch(new Request("http://127.0.0.1:1/docs/read"), "")
    expect(await result?.json()).toEqual(["font", "public", 404])
  } finally {
    await workers.close()
    await hamur.hooks.callHook("close")
  }
}, 30_000)

test("the dev worker loads the check of public files only for a path that exists, and checks it on every request", async () => {
  const app = await createApp({
    "app/pages/index.ts": 'export default () => "home"',
    "public/label.txt": "label",
    "server/secret.txt": "hidden words",
    "server/index.ts": 'export { loaded } from "./loaded.ts"',
    "server/loaded.ts": `import { createRequire } from "node:module"
import { defineHandler } from "hamur/server"
export const loaded = defineHandler({ route: "/loaded", raw: true, method: "GET", handler: () =>
  Response.json(Object.keys(createRequire(import.meta.url).cache)) })`,
  })
  apps.push(app)
  const hamur = await createContext({
    rootDir: app.root,
    dev: true,
    overrides: { routeRules: { "/r/**": { rewrite: "/**" } } },
  })
  const dir = join(app.root, ".hamur/dev")
  await writeDevBunfig(app.root, dir)
  const workers = createSsrWorkers(hamur, dir)
  const link = join(app.root, "public/late.txt")
  const get = async (path: string) => {
    const answer = await workers.fetch(new Request("http://localhost" + path, { headers: { accept: "text/html" } }), "")
    return { status: answer!.status, text: await answer!.text() }
  }
  const buildModules = async () =>
    (JSON.parse((await get("/loaded")).text) as string[]).filter((file) => file.includes("/src/build/"))
  const refused = async (path: string) => {
    const { status, text } = await get(path)
    expect(status).toBe(500)
    expect(text).not.toContain("hidden words")
    expect(text).toContain("HAMUR_E1371")
  }
  try {
    expect(await workers.rebuild()).toBe(true)
    expect((await get("/")).status).toBe(200)
    expect((await get("/r/late.txt")).status).toBe(404)
    expect(await buildModules()).toEqual([])

    await symlink("../server/secret.txt", link)
    await refused("/r/late.txt")
    expect(await buildModules()).not.toEqual([])
    await unlink(link)
    expect((await get("/r/late.txt")).status).toBe(404)
    await writeFile(link, "file")
    expect(await get("/r/late.txt")).toEqual({ status: 200, text: "file" })
    await unlink(link)
    await symlink("label.txt", link)
    expect(await get("/r/late.txt")).toEqual({ status: 200, text: "label" })
    await unlink(link)
    await symlink("../server", link)
    await refused("/r/late.txt")
    await refused("/r/late.txt/secret.txt")
  } finally {
    await workers.close()
    await hamur.hooks.callHook("close")
  }
}, 30_000)
