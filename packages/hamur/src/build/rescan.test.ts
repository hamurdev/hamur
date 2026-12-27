import { afterEach, expect, test } from "bun:test"
import { join } from "node:path"
import { createApp, type FakeApp } from "../../../../tests/utils/app.ts"
import { addPage, defineModule } from "../kit/index.ts"
import { metaLiteralsChanged, ssrOf } from "../scan/page-meta.ts"
import { createContext, rescanSources } from "./context.ts"
import { posix } from "../../../../tests/utils/paths.ts"

const DEFINE_CONFIG = JSON.stringify(join(import.meta.dir, "../config/use.ts"))

const KIT = join(import.meta.dir, "../kit/index.ts")
let app: FakeApp | undefined
afterEach(() => app?.cleanup())

const MODULE = `import { addAppPlugin, addLayout, addPage, addRouteMiddleware, createResolver, defineModule } from ${JSON.stringify(KIT)};
export default defineModule({
  meta: { name: "rescan" },
  setup() {
    const r = createResolver(import.meta.url);
    addLayout({ name: "module-layout", file: r.resolve("./runtime/layout.ts") });
    addRouteMiddleware({ path: r.resolve("./runtime/guard.ts"), global: true });
    addAppPlugin(r.resolve("./runtime/plugin.ts"));
    addPage({ name: "module-page", path: "/module", file: r.resolve("./runtime/page.ts") });
  },
});
`

test("a rescan after files are added keeps the layouts, middleware, plugins and pages modules added", async () => {
  app = await createApp(
    {
      "modules/rescan.ts": MODULE,
      "app/pages/index.ts": "export default () => 'home';\n",
      "app/layouts/default.ts": "export default () => '';\n",
    },
    `import rescan from "./modules/rescan.ts";
import { defineConfig } from ${DEFINE_CONFIG}\nexport default defineConfig(() => ({ framework: "fake", use: [rescan()] }));`,
  )
  const hamur = await createContext({ rootDir: app.root })
  await app.write("app/layouts/wide.ts", "export default () => '';\n")
  await app.write("app/middleware/auth.ts", "export default () => {};\n")
  await app.write("app/plugins/analytics.ts", "export default () => {};\n")
  await app.write("app/pages/about.ts", "export default () => 'about';\n")

  await rescanSources(hamur)

  expect(hamur.layouts.map((layout) => layout.name)).toEqual(["default", "wide", "module-layout"])
  expect(hamur.middleware.map((entry) => posix(entry.path.slice(app!.root.length + 1)))).toEqual([
    "modules/runtime/guard.ts",
  ])
  expect(hamur.plugins.map((plugin) => posix(plugin.src.slice(app!.root.length + 1)))).toEqual([
    "modules/runtime/plugin.ts",
    "app/plugins/analytics.ts",
  ])
  expect(hamur.routes.map((route) => route.name).sort()).toEqual(["about", "index", "module-page"])
})

test("a rescan after a file is removed drops it, and an app file of a module's name still wins", async () => {
  app = await createApp(
    {
      "modules/rescan.ts": MODULE,
      "app/pages/index.ts": "export default () => 'home';\n",
      "app/layouts/module-layout.ts": "export default () => '';\n",
    },
    `import rescan from "./modules/rescan.ts";
import { defineConfig } from ${DEFINE_CONFIG}\nexport default defineConfig(() => ({ framework: "fake", use: [rescan()] }));`,
  )
  const hamur = await createContext({ rootDir: app.root })
  expect(hamur.layouts).toEqual([{ name: "module-layout", file: join(app.root, "app/layouts/module-layout.ts") }])
  await Bun.file(join(app.root, "app/layouts/module-layout.ts")).delete()

  await rescanSources(hamur)

  expect(hamur.layouts).toEqual([{ name: "module-layout", file: join(app.root, "modules/runtime/layout.ts") }])
})

const ROUTES_MODULE = `import { addServer, createResolver, defineModule } from ${JSON.stringify(KIT)};
export default defineModule({
  meta: { name: "routes" },
  setup() {
    addServer(createResolver(import.meta.url).resolve("./door.ts"));
  },
});
`
const DEFINE_USERS = (name: string, route: string) =>
  `export const ${name} = defineHandler({ route: "${route}", handler: () => "user" });\n`

test("a server route clash introduced in dev is reported and the previous routes keep serving", async () => {
  app = await createApp(
    {
      "modules/routes.ts": ROUTES_MODULE,
      "modules/door.ts": `export { getUid } from "./uid.ts";\n`,
      "modules/uid.ts": DEFINE_USERS("getUid", "/api/users/:uid"),
      "app/pages/index.ts": "export default () => 'home';\n",
    },
    `import routes from "./modules/routes.ts";
import { defineConfig } from ${DEFINE_CONFIG}\nexport default defineConfig(() => ({ framework: "fake", use: [routes()] }));`,
  )
  const hamur = await createContext({ rootDir: app.root })
  const before = { routes: hamur.routes, serverRoutes: hamur.serverRoutes }
  await app.write("app/pages/about.ts", "export default () => 'about';\n")
  await app.write("server/id.ts", DEFINE_USERS("getId", "/api/users/:id"))
  await app.write("server/index.ts", `export { getId } from "./id.ts";\n`)

  await expect(rescanSources(hamur)).rejects.toThrow(
    'Server route "/api/users/:uid" (modules/uid.ts#getUid, door modules/door.ts) conflicts with "/api/users/:id" (server/id.ts#getId, door server/index.ts)',
  )

  expect(hamur.routes).toBe(before.routes)
  expect(hamur.serverRoutes).toBe(before.serverRoutes)
  expect(hamur.routes.map((route) => route.name)).toEqual(["index"])

  await Bun.file(join(app.root, "server/index.ts")).delete()
  await rescanSources(hamur)
  expect(hamur.routes.map((route) => route.name).sort()).toEqual(["about", "index"])
  expect(hamur.serverRoutes.map((route) => route.path)).toEqual(["/api/users/:uid"])
})

const TEMPLATE_MODULE = `import { addTemplate, defineModule, updateTemplates } from ${JSON.stringify(KIT)};
globalThis.__hamurStamp = 1;
export default defineModule({
  meta: { name: "templates" },
  hooks: {
    "dev:ready": () => updateTemplates({ filter: (template) => template.filename === "a.json" }),
  },
  setup() {
    addTemplate({ filename: "paths.json", write: true, getContents: (hamur) => JSON.stringify(hamur.routes.map((route) => route.path)) });
    addTemplate({ filename: "a.json", write: true, getContents: () => JSON.stringify({ stamp: globalThis.__hamurStamp }) });
    addTemplate({ filename: "b.json", write: true, getContents: () => JSON.stringify({ stamp: globalThis.__hamurStamp }) });
  },
});
`

test("a rescan rewrites the write templates, and updateTemplates rewrites the ones its filter accepts", async () => {
  app = await createApp(
    { "modules/templates.ts": TEMPLATE_MODULE, "app/pages/index.ts": "export default () => 'home';\n" },
    `import templates from "./modules/templates.ts";

import { defineConfig } from ${DEFINE_CONFIG}\nexport default defineConfig(() => ({ framework: "fake", use: [templates()] }));`,
  )
  const hamur = await createContext({ rootDir: app.root })
  const read = (name: string) => Bun.file(join(app!.root, ".hamur", name)).text()
  expect(await read("paths.json")).toBe('["/"]')

  await app.write("app/pages/about.ts", "export default () => 'about';\n")
  await rescanSources(hamur)
  expect(JSON.parse(await read("paths.json")).sort()).toEqual(["/", "/about"])

  ;(globalThis as Record<string, unknown>).__hamurStamp = 2
  await hamur.hooks.callHook("dev:ready", { url: "http://localhost" })
  expect(await read("a.json")).toBe('{"stamp":2}')
  expect(await read("b.json")).toBe('{"stamp":1}')
  delete (globalThis as Record<string, unknown>).__hamurStamp
})

const TOOL = (name: string) =>
  `import { defineTool } from "hamur/app";\nexport default defineTool({ name: "${name}", description: "d", execute: () => 1 });\n`

test("a rescan reads the app's tools and the pages' tools again and keeps a module's", async () => {
  app = await createApp(
    {
      "modules/tools.ts": `import { addTool, createResolver, defineModule } from ${JSON.stringify(KIT)};
export default defineModule({
  meta: { name: "tools" },
  setup() {
    addTool({ src: createResolver(import.meta.url).resolve("../tools/lookup.ts") });
  },
});
`,
      "tools/lookup.ts": TOOL("lookup"),
      "app/pages/index.ts": "export default () => 'home';\n",
    },
    `import tools from "./modules/tools.ts";
import { defineConfig } from ${DEFINE_CONFIG}\nexport default defineConfig(() => ({ framework: "fake", experimental: { webmcp: true }, use: [tools()] }));`,
  )
  const hamur = await createContext({ rootDir: app.root })
  expect(hamur.tools.map((tool) => tool.name)).toEqual(["lookup"])
  expect(hamur.pageTools).toEqual([])
  await app.write("app/tools/search.ts", TOOL("search"))
  await app.write(
    "app/pages/about.ts",
    `import { defineTool } from "hamur/app";\nexport default () => 'about';\nexport const tools = [defineTool({ name: "about", description: "d", execute: () => 1 })];\n`,
  )

  await rescanSources(hamur)

  expect(hamur.tools.map((tool) => tool.name)).toEqual(["search", "lookup"])
  expect(hamur.pageTools).toEqual([{ route: "about", file: join(app.root, "app/pages/about.ts"), names: ["about"] }])
})

test("a failed rescan keeps the previous folder SSR setting and dev comparison", async () => {
  const folder = "app/pages/_meta.ts"
  app = await createApp(
    {
      [folder]: "export const meta = { ssr: false }",
      "app/pages/about.ts": "export default () => 'about'",
    },
    `import { defineConfig } from ${DEFINE_CONFIG}
export default defineConfig(() => ({ framework: "fake" }));`,
  )
  const hamur = await createContext({ rootDir: app.root })
  const before = hamur.routes[0]!
  const path = join(app.root, folder)
  expect(ssrOf(before)).toEqual({ value: false, folder: path })
  await app.write(folder, "export const meta = { ssr: true }")
  let reject = true
  hamur.hooks.hook("server:extend", () => {
    if (reject) throw new Error("stop discovery")
  })
  await expect(rescanSources(hamur)).rejects.toThrow("stop discovery")
  expect(hamur.routes[0]).toBe(before)
  expect(ssrOf(before)).toEqual({ value: false, folder: path })
  expect(await metaLiteralsChanged(hamur.routes, [path])).toBe(true)
  reject = false
  await rescanSources(hamur)
  expect(ssrOf(hamur.routes[0]!)).toEqual({ value: true, folder: path })
  expect(await metaLiteralsChanged(hamur.routes, [path])).toBe(false)
})

test("a route added by a hook can inherit a scanned folder's SSR setting", async () => {
  app = await createApp({
    "app/pages/_meta.ts": "export const meta = { ssr: false }",
    "app/pages/about.ts": "export default () => 'about'",
    "app/extra.ts": "export default () => 'extra'",
  })
  const folder = join(app.root, "app/pages/_meta.ts")
  const file = join(app.root, "app/extra.ts")
  const hamur = await createContext({
    rootDir: app.root,
    overrides: {
      hooks: {
        "pages:extend": (routes) => {
          routes.push({ file, name: "extra", path: "/extra", children: [], folderConfig: [folder] })
        },
      },
    },
  })
  expect(ssrOf(hamur.routes.find((route) => route.name === "extra")!)).toEqual({ value: false, folder })
})

test("a failed rescan keeps the active addPage literals until a successful scan", async () => {
  const page = (ssr: boolean) => `export const meta = { ssr: ${ssr} }; export default () => 'module'`
  app = await createApp({ "module.ts": page(false), "side.ts": page(false) })
  const file = join(app.root, "module.ts")
  const side = join(app.root, "side.ts")
  const extra = defineModule({
    meta: { name: "extra" },
    setup() {
      addPage({
        name: "extra",
        path: "/extra",
        file,
        slots: { side: { routes: [{ name: "side", path: "/extra", file: side, children: [] }], intercepts: [] } },
      })
    },
  })
  const hamur = await createContext({ rootDir: app.root, overrides: { use: [extra()] } })
  const before = hamur.routes[0]!
  const settings = (route: typeof before) => [ssrOf(route).value, ssrOf(route.slots!.side!.routes[0]!).value]
  expect(settings(before)).toEqual([false, false])
  await app.write("module.ts", page(true))
  await app.write("side.ts", page(true))
  hamur.hooks.hookOnce("server:extend", () => {
    throw new Error("stop discovery")
  })
  await expect(rescanSources(hamur)).rejects.toThrow("stop discovery")
  expect(settings(hamur.routes[0]!)).toEqual([false, false])
  expect(await metaLiteralsChanged(hamur.routes, [file])).toBe(true)
  expect(await metaLiteralsChanged(hamur.routes, [side])).toBe(true)
  await rescanSources(hamur)
  expect(settings(hamur.routes[0]!)).toEqual([true, true])
  expect(await metaLiteralsChanged(hamur.routes, [file, side])).toBe(false)
  expect(settings(before)).toEqual([false, false])
})
