import { expect, spyOn, test } from "bun:test"
import { join } from "node:path"
import { createApp } from "../../../../tests/utils/app.ts"
import { globState } from "../build/glob.ts"
import { kitState } from "../kit/context.ts"
import { addWatchDir } from "../kit/dev.ts"
import { addRouteRules } from "../kit/kit.ts"
import { defineModule } from "../kit/module.ts"
import { addBuildLogSink } from "../log/index.ts"
import { DEV_PLUGINS_KEY } from "./bridge.ts"
import { writeDevBunfig } from "./bunfig.ts"
import * as mcp from "./mcp.ts"
import { openDevConfig } from "./plan.ts"
import * as rewrites from "./rewrite.ts"
import { runDev, SHELL_ROUTE, type DevParts, type DevSocketsData } from "./runner.ts"
import { baseline } from "./stamps.ts"
import * as virtual from "./virtual.ts"
import * as watch from "./watch.ts"

async function withRunner(
  run: (runner: {
    parts: DevParts
    get(path: string, headers?: HeadersInit): Promise<Response>
    home(onRequest?: () => void): Promise<string>
    client: virtual.DevVirtual
    save(file: string, text: string): Promise<void>
    write(file: string, text: string): Promise<void>
    notice(file: string): void
    dispatch(...files: string[]): void
    settled(): Promise<boolean>
    effects: string[]
  }) => Promise<void>,
  {
    onArm,
    sources,
    config,
    srcDir = "app",
  }: { onArm?: () => void; sources?: Record<string, string>; config?: string; srcDir?: string } = {},
) {
  const cwd = process.cwd()
  const host = globalThis as Record<string, unknown>
  const plugins = host[DEV_PLUGINS_KEY]
  const app = await createApp(
    {
      [`${srcDir}/pages/index.ts`]:
        srcDir === "."
          ? 'import record from "../records/old.json"; export default () => JSON.stringify(record)'
          : 'export default () => "home"',
      "app/documents/note.txt": "first",
      "app/icon.svg": "<svg></svg>",
      ".hamur/mail/old.json": "{}",
      "records/old.json": "{}",
      ...sources,
    },
    config,
  )
  const mail = defineModule({
    meta: { name: "mail" },
    setup() {
      addWatchDir(".hamur/mail", { files: ["*.json"] })
      addWatchDir("records", { files: ["*.json"] })
    },
  })
  const options = { rootDir: app.root, overrides: { srcDir, use: [mail()], devServer: { hmr: false } } }
  const effects: string[] = []
  const remove = addBuildLogSink({
    write({ msg }) {
      if (msg.includes(": server rebuilt in ")) effects.push(msg.split(": server rebuilt in ")[0]!)
      if (msg === "Reloading the browser") effects.push("reload")
    },
  })
  const files = spyOn(watch, "watchFiles").mockImplementation(() => ({
    close() {},
    notify() {},
    async touch() {
      return true
    },
    watched: () => [],
    async armed() {
      onArm?.()
      return true
    },
  }))
  const client = spyOn(virtual, "createDevVirtual")
  let server: Bun.Server<DevSocketsData> | undefined
  let parts: DevParts | undefined
  try {
    await writeDevBunfig(app.root, join(app.root, ".hamur/dev"))
    parts = await runDev(options, await openDevConfig(options, await baseline(options)), { embedded: true })
    const [, dispatch, notice] = files.mock.calls[0]!
    const current = client.mock.calls[0]![5]!
    const path = (file: string) => join(app.root, file)
    parts.hamur.hooks.hook("dev:change", (change) => {
      effects.push(change.relative)
    })
    function get(url: string, headers: HeadersInit = {}, onRequest?: () => void) {
      server ??= Bun.serve<DevSocketsData>({
        port: 0,
        hostname: "127.0.0.1",
        routes: { [SHELL_ROUTE]: new Response("<html></html>") },
        async fetch(request, host) {
          onRequest?.()
          return (await parts!.fetch(request, host)) ?? new Response(null, { status: 404 })
        },
      })
      return fetch(new URL(url, server.url), { headers })
    }
    await run({
      parts,
      get,
      async home(onRequest) {
        return (await get("/", { accept: "text/html" }, onRequest)).text()
      },
      client: client.mock.results[0]!.value as virtual.DevVirtual,
      write: app.write,
      async save(file, text) {
        await app.write(file, text)
        notice!(path(file))
        // A policy or module file alone need not hold requests. Give this batch a waiter too.
        notice!(path("app/pages/index.ts"))
        dispatch([path(file)])
        await current("client.js")
      },
      notice: (file) => notice!(path(file)),
      dispatch: (...batch) => dispatch(batch.map(path)),
      settled: () => current("client.js"),
      effects,
    })
  } finally {
    client.mockRestore()
    files.mockRestore()
    remove()
    await server?.stop(true)
    await parts?.close()
    try {
      expect(process.cwd()).toBe(cwd)
      expect(host[DEV_PLUGINS_KEY]).toBe(plugins)
    } finally {
      process.chdir(cwd)
      await app.cleanup()
    }
  }
}

test("a failed watcher start releases the host's working directory and plugin bridge", async () => {
  const start = withRunner(async () => {}, {
    onArm() {
      throw new Error("watcher failed to start")
    },
  })
  await expect(start).rejects.toThrow("watcher failed to start")
})

test("with HMR off a named file the browser never loaded only calls dev:change", async () => {
  await withRunner(async ({ parts, notice, dispatch, settled, effects }) => {
    const file = ".hamur/mail/one.json"
    await Bun.write(join(parts.hamur.options.rootDir, file), "{}")
    notice(file)
    dispatch(file)
    await settled()
    expect(effects).toEqual([file])
  })
})

test("with srcDir at the root an outbox record only calls dev:change", async () => {
  await withRunner(
    async ({ parts, notice, dispatch, settled, effects }) => {
      const file = ".hamur/mail/one.json"
      await Bun.write(join(parts.hamur.options.rootDir, file), "{}")
      notice(file)
      dispatch(file)
      await settled()
      expect(effects).toEqual([file])
    },
    { srcDir: "." },
  )
})

test("adding a missing import in a named source folder repairs a failed server build", async () => {
  await withRunner(
    async ({ parts, notice, dispatch, settled, effects }) => {
      const page = "pages/index.ts"
      const file = "records/new.json"
      const errors: string[] = []
      const remove = addBuildLogSink({
        write({ msg }) {
          errors.push(msg)
        },
      })
      try {
        await Bun.write(
          join(parts.hamur.options.rootDir, page),
          'import record from "../records/new.json"; export default () => record.title',
        )
        notice(page)
        dispatch(page)
        await settled()
        expect(errors.join("\n")).toContain("HAMUR_E1178")
        expect(errors.join("\n")).toContain("new.json")
      } finally {
        remove()
      }
      effects.length = 0
      await Bun.write(join(parts.hamur.options.rootDir, file), '{"title":"repaired"}')
      notice(file)
      dispatch(file)
      await settled()
      expect(effects).toEqual([file, file, "reload"])
    },
    { srcDir: "." },
  )
})

test("a named file imported by a page still feeds the server", async () => {
  await withRunner(
    async ({ parts, notice, dispatch, settled, effects }) => {
      const file = "records/old.json"
      await Bun.write(join(parts.hamur.options.rootDir, file), '{"title":"updated"}')
      notice(file)
      dispatch(file)
      await settled()
      expect(effects).toEqual([file, file, "reload"])
    },
    { srcDir: "." },
  )
})

test("a document takes precedence over an icon and a hook may request another reload", async () => {
  await withRunner(async ({ parts, notice, dispatch, settled, effects }) => {
    parts.hamur.hooks.hook("dev:change", (change) => {
      change.rebuildServer = true
      change.reload = true
    })
    const batch = ["app/icon.svg", "app/documents/note.txt"]
    batch.forEach(notice)
    dispatch(...batch)
    await settled()
    expect(effects).toEqual([...batch, "Document changed", "reload", "reload"])
  })
}, 30000)

test("adding a page wins over a document edit and HMR off adds no extra reload", async () => {
  await withRunner(async ({ parts, notice, dispatch, settled, effects }) => {
    const batch = ["app/documents/note.txt", "app/pages/added.ts"]
    await Bun.write(join(parts.hamur.options.rootDir, batch[1]!), 'export default () => "added"')
    batch.forEach(notice)
    dispatch(...batch)
    await settled()
    expect(effects).toEqual([...batch, "Files added or removed", "reload"])
  })
}, 30000)

test("the client waits for the saves noticed before it connected, even before debounce", async () => {
  await withRunner(async ({ parts, notice, dispatch, settled, effects, client }) => {
    const first = "app/documents/note.txt"
    const second = "app/icon.svg"
    const started = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const next = Promise.withResolvers<void>()
    const finish = Promise.withResolvers<void>()
    parts.hamur.hooks.hook("dev:change", async ({ relative }) => {
      if (relative === first) {
        started.resolve()
        await release.promise
      }
      if (relative === second) {
        next.resolve()
        await finish.promise
      }
    })
    const done: string[] = []
    notice(first)
    const a = settled().then(() => done.push("first"))
    notice(first)
    dispatch(first)
    try {
      await started.promise
      expect(done).toEqual([])
      dispatch("notes.md")
      notice(second)
      dispatch(second)
      const b = settled().then(() => done.push("second"))
      release.resolve()
      await next.promise
      await a
      expect(done).toEqual(["first"])
      expect(effects).toEqual([first, "Document changed", "reload", "notes.md", "reload", second])
      finish.resolve()
      await b
      expect(done).toEqual(["first", "second"])
      expect(effects.slice(-2)).toEqual([second, "Icon or image files changed"])
      expect(client.reloadCount()).toBe(3)
    } finally {
      release.resolve()
      finish.resolve()
    }
  })
}, 30000)

test("closing before debounce releases a client waiting for the save", async () => {
  await withRunner(async ({ parts, notice, settled }) => {
    notice("app/documents/note.txt")
    const client = settled()
    await parts.close()
    expect(await Promise.race([client, false])).toBe(true)
  })
}, 30000)

test("a failed structure update releases its waiters and the next save still runs", async () => {
  await withRunner(async ({ notice, dispatch, settled, effects, client }) => {
    const update = spyOn(watch.FileSet.prototype, "update").mockRejectedValueOnce(new Error("rescan failed"))
    try {
      notice("app/documents/note.txt")
      dispatch("app/documents/note.txt")
      await settled()
      expect(update).toHaveBeenCalledTimes(1)
      notice("app/icon.svg")
      dispatch("app/icon.svg")
      await settled()
      expect(effects).toEqual(["app/documents/note.txt", "app/icon.svg", "Icon or image files changed"])
      expect(client.reloadCount()).toBe(1)
    } finally {
      update.mockRestore()
    }
  })
}, 30000)

test("fixing a new page whose path clashed with another page gives it a route", async () => {
  await withRunner(async ({ parts: { hamur }, notice, dispatch, settled, effects }) => {
    const page = "app/pages/added.ts"
    const save = async (source: string) => {
      await Bun.write(join(hamur.options.rootDir, page), source)
      notice(page)
      dispatch(page)
      await settled()
    }
    await save('export const meta = { path: "/" }; export default () => "added"')
    expect(hamur.routes.map((route) => route.path)).toEqual(["/"])
    expect(effects).toEqual([page, page, "reload"])
    effects.length = 0
    await save('export default () => "added"')
    expect(hamur.routes.map((route) => route.path)).toContain("/added")
    expect(effects).toEqual([page, "Files added or removed", "reload"])
  })
}, 30000)

const policy = "server/policies/read.cedar"
const sources = {
  "redirects.json": "[]",
  "server/policies/schema.cedarschema":
    "entity User; entity File; action read appliesTo { principal: [User], resource: [File] };",
  "server/policies/entities.ts":
    'import { defineEntities } from "hamur/server"; export default defineEntities({ principal: () => null, sources: { User: () => [], File: () => [] } })',
  [policy]: "permit (principal, action, resource);",
  "shop/events.ts": 'import { defineAppEvents } from "hamur/server"; export default defineAppEvents({})',
}
const config = `import { addAppEvents, defineModule } from "hamur/kit"
import { defineConfig } from ${JSON.stringify(join(import.meta.dir, "../config/use.ts"))}
const shop = defineModule({ meta: { name: "shop" }, setup() { addAppEvents(import.meta.dir + "/shop/events.ts") } })
export default defineConfig(() => ({ framework: "fake", redirects: "redirects.json", experimental: { webmcp: true }, use: [shop()] }))`

test("a policy error leaves the last good set in use and shows the failing line", async () => {
  await withRunner(
    async ({ parts: { hamur }, client, write, notice, dispatch, settled }) => {
      expect(kitState(hamur).appEvents.some((entry) => entry.module === "shop")).toBe(true)
      expect(kitState(hamur).watchDirs).toHaveLength(2)
      const last = hamur.authz
      expect(last).toBeDefined()
      const broadcast = spyOn(client, "broadcast")
      await write(policy, "permit (")
      notice(policy)
      notice("app/pages/index.ts")
      dispatch(policy, "app/pages/index.ts")
      await settled()
      expect(hamur.authz).toBe(last)
      expect(JSON.parse(broadcast.mock.calls[0]![0])).toMatchObject({ type: "overlay", error: { line: 1 } })
    },
    { sources, config },
  )
}, 30000)

for (const file of ["redirects.json", "app/tools/bad.ts", "shop/events.ts", policy]) {
  test(`an invalid ${file} still lets the page saved with it rebuild`, async () => {
    await withRunner(
      async ({ home, write, notice, dispatch, settled }) => {
        const page = "app/pages/index.ts"
        await write(file, "export default {}")
        await write(page, 'export default () => "edited"')
        notice(file)
        notice(page)
        dispatch(file, page)
        await settled()
        expect(await home()).toContain("edited")
        await write(page, 'export default () => "another edit"')
        notice(page)
        dispatch(page)
        await settled()
        expect(await home()).toContain("another edit")
      },
      { sources, config },
    )
  }, 30000)
}

test("an image added on its own refreshes a glob and counts as an edit next time", async () => {
  await withRunner(
    async ({ parts: { hamur }, write, notice, dispatch, settled, effects }) => {
      const image = "app/pages/opengraph-image.gif"
      const state = globState(hamur)
      expect(state.records.size).toBe(1)
      const version = state.version
      await write(image, "GIF89a\x01\0\x01\0")
      notice(image)
      dispatch(image)
      await settled()
      const after = state.version
      await write(image, "GIF89a\x02\0\x01\0")
      notice(image)
      dispatch(image, "notes.md")
      await settled()
      expect({ after, effects }).toEqual({
        after: version + 1,
        effects: [image, "Icon or image files changed", image, "notes.md", "Icon or image files changed", "reload"],
      })
    },
    {
      sources: {
        "app/pages/index.ts":
          'const images = import.meta.glob("./*.gif", { query: "?raw", eager: true }); export default () => Object.keys(images).join(",")',
      },
    },
  )
}, 30000)

test("data is refreshed before a reload requested by a hook", async () => {
  await withRunner(
    async ({ parts, client, notice, dispatch, settled, effects }) => {
      const file = "app/value.server.ts"
      const refresh = client.refreshData
      client.refreshData = async () => {
        await refresh()
        effects.push("data")
      }
      parts.hamur.hooks.hook("dev:change", (change) => {
        change.reload = true
      })
      notice(file)
      dispatch(file)
      await settled()
      expect(effects).toEqual([file, file, "data", "reload"])
    },
    { sources: { "app/value.server.ts": "export default 1" } },
  )
}, 30000)

test("a restart ends the batch before a document rebuild", async () => {
  await withRunner(async ({ write, notice, dispatch, settled, effects }) => {
    await write("hamur.config.ts", "export default {}")
    const batch = ["hamur.config.ts", "app/documents/note.txt"]
    batch.forEach(notice)
    dispatch(...batch)
    await settled()
    expect(effects).toEqual([...batch, "reload"])
  })
}, 30000)

test("a request waits for a followed module outside the app", async () => {
  const events = "shop/events.ts"
  const shop = await createApp({ [events]: sources[events] })
  const file = join(shop.root, events)
  const update = spyOn(watch, "watchFileList").mockImplementation(() => ({ update() {}, close() {} }))
  try {
    await withRunner(
      async ({ parts, write, home, notice, dispatch, settled }) => {
        const requested = Promise.withResolvers<void>()
        parts.hamur.hooks.hook("dev:change", async (change) => {
          if (change.file !== file) return
          await requested.promise
          await write("app/pages/index.ts", 'export default () => "updated by the module"')
        })
        await shop.write(events, sources[events] + "\n")
        update.mock.calls[0]![0](file)
        const html = await home(requested.resolve)
        notice("app/icon.svg")
        dispatch("app/icon.svg")
        await settled()
        expect(html).toContain("updated by the module")
      },
      { sources, config: config.replace('import.meta.dir + "/shop/events.ts"', JSON.stringify(file)) },
    )
  } finally {
    update.mockRestore()
    await shop.cleanup()
  }
}, 30000)

test("a public config edit during a hook does not count as the rebuild it asks for", async () => {
  await withRunner(async ({ parts: { hamur }, write, notice, dispatch, settled, effects }) => {
    const file = "notes.md"
    hamur.hooks.hook("dev:change", async (change) => {
      if (change.relative !== file) return
      await kitState(hamur).devServerConfig!.patchPublic(["name"], "demo")
      change.rebuildServer = true
    })
    await write(file, "edited")
    dispatch(file)
    notice("app/icon.svg")
    dispatch("app/icon.svg")
    await settled()
    expect(effects.slice(0, 4)).toEqual([file, "runtime config edited", "dev:change", "reload"])
  })
}, 30000)

const added = "app/pages/added.ts"
const clash = 'export const meta = { path: "/" }; export default () => "added"'

test("an existing page still rebuilds while a new page clashes", async () => {
  await withRunner(async ({ write, notice, dispatch, settled, home }) => {
    await write(added, clash)
    notice(added)
    dispatch(added)
    await settled()
    const page = "app/pages/index.ts"
    await write(page, 'export default () => "changed while broken"')
    notice(page)
    dispatch(page)
    await settled()
    expect(await home()).toContain("changed while broken")
  })
})

test("a policy that compiled during a failed scan takes effect when the page is fixed", async () => {
  await withRunner(
    async ({ parts: { hamur }, save }) => {
      await save(added, clash)
      await save(policy, '@id("changed") forbid (principal, action, resource);')
      await save(added, 'export default () => "added"')
      expect(hamur.routes.map((route) => route.path)).toContain("/added")
      expect(hamur.authz!.policies.map((p) => p.id)).toEqual(["changed"])
    },
    { sources, config },
  )
})

test("a first failed scan still builds a component saved with the page and honors the hook", async () => {
  const component = "app/card.ts"
  await withRunner(
    async ({ parts: { hamur }, write, notice, dispatch, settled, home, client }) => {
      hamur.hooks.hook("dev:change", (change) => {
        change.rebuildServer = true
        change.reload = true
      })
      await write(added, clash)
      await write(component, 'export default "edited card"')
      notice(added)
      notice(component)
      dispatch(added, component)
      await settled()
      expect([client.reloadCount(), (await home()).includes("edited card")]).toEqual([1, true])
    },
    {
      sources: {
        "app/pages/index.ts": 'import card from "../card"; export default () => card',
        [component]: 'export default "old card"',
      },
    },
  )
})

const handler = "server/shops.ts"
const shops = {
  "server/index.ts": 'export { listShops } from "./shops"',
  [handler]:
    'import { defineHandler } from "hamur/server"; export const listShops = defineHandler({ method: "GET", handler: () => [{ shop: "old" }] })',
}

test("a door edit during a failed scan reports the clash once and rebuilds", async () => {
  await withRunner(
    async ({ save, effects }) => {
      await save(added, clash)
      effects.length = 0
      const errors: string[] = []
      const remove = addBuildLogSink({
        write({ msg }) {
          if (msg.includes("HAMUR_E1043")) errors.push(msg)
        },
      })
      try {
        await save(handler, shops[handler].replace("old", "new"))
        expect([errors.length, effects]).toEqual([1, [handler, handler]])
      } finally {
        remove()
      }
    },
    { sources: shops },
  )
})

test("a policy error reaches reconnecting pages until the policy compiles", async () => {
  await withRunner(
    async ({ client, save, write, notice, dispatch, settled }) => {
      const overlays = (bare: boolean) => {
        const messages: string[] = []
        const socket = {
          data: { bare, reload: String(client.reloadCount()) },
          send: (text: string) => messages.push(text),
        }
        client.open(socket)
        client.close(socket)
        return messages
          .map((text) => JSON.parse(text))
          .filter((message) => message.type === "overlay")
          .map((message) => message.error.line)
      }
      const page = "app/pages/index.ts"
      await write(policy, "permit (")
      await write(page, 'export default () => "new"')
      notice(policy)
      notice(page)
      dispatch(policy, page)
      await settled()
      expect(client.reloadCount()).toBe(1)
      expect(overlays(false)).toEqual([1])
      await save(page, 'export default () => "again"')
      expect(overlays(true)).toEqual([1])
      await save(policy, sources[policy])
      expect(overlays(false)).toEqual([])
    },
    { sources, config },
  )
})

test("a module event that completes a failed scan refreshes the entries stub", async () => {
  await withRunner(
    async ({ parts: { hamur }, save, write }) => {
      const page = "app/pages/[shop].ts"
      await save(page, clash)
      await write(
        page,
        'import { listShops } from "#server"; export const entries = listShops; export default () => "shop"',
      )
      const rewrite = spyOn(rewrites, "rewriteInPlace")
      try {
        await save("shop/events.ts", sources["shop/events.ts"] + "\n")
        expect(rewrite).toHaveBeenCalledWith(join(hamur.options.rootDir, handler))
      } finally {
        rewrite.mockRestore()
      }
    },
    { sources: { ...sources, ...shops }, config },
  )
})

const protectedFile = {
  ...sources,
  "server/policies/entities.ts": `import { defineEntities } from "hamur/server"
const load = ids => ids.map(id => ({ id, attrs: {} }))
export default defineEntities({ principal: () => ({ type: "User", id: "1" }), sources: { User: load, File: load } })`,
  "server/index.ts": 'export { read } from "./read"',
  "server/read.ts":
    'import { defineHandler, authorize } from "hamur/server"; export const read = defineHandler({ route: "/read", method: "GET", handler: async (_, {event}) => { await authorize(event, "read", { type: "File", id: "1" }); return "allowed" } })',
}
const forbid = "forbid (principal, action, resource);"

const brokenTemplate = {
  filename: "broken.txt",
  write: true,
  getContents() {
    throw new Error("template failed")
  },
}

for (const failure of ["clash", "clash with another edit", "template"]) {
  test(`a new forbid applies on the next request despite a ${failure}`, async () => {
    await withRunner(
      async ({ parts: { hamur }, get, save, write, notice, dispatch, settled, client }) => {
        expect((await get("/read")).status).toBe(200)
        if (failure === "template") hamur.templates.push(brokenTemplate)
        else await save(added, clash)
        const before = client.reloadCount()
        if (failure === "clash with another edit") {
          const record = "records/old.json"
          await write(record, '{"id":1}')
          await write(policy, forbid)
          notice(record)
          notice(policy)
          dispatch(policy, record)
          await settled()
        } else await save(policy, forbid)
        expect([(await get("/read")).status, client.reloadCount() - before]).toEqual([403, 1])
      },
      { sources: protectedFile, config },
    )
  })
}

test("a failed template leaves public files and app endpoints on the same rules as the scan", async () => {
  await withRunner(
    async ({ parts: { hamur }, get, save }) => {
      expect((await get("/private.txt")).status).toBe(200)
      hamur.hooks.hook("server:extend", () =>
        addRouteRules({
          "/private.txt": { basicAuth: { username: "u", password: "p" } },
          "/notice.txt": { headers: { "x-version": "new" } },
        }),
      )
      hamur.templates.push(brokenTemplate)
      await save("server/index.ts", 'export { ping } from "./ping"')
      expect(hamur.serverRoutes.map((route) => route.path)).toContain("/_hamur/ping")
      expect([
        (await get("/private.txt")).status,
        (await get("/notice.txt")).headers.get("x-version"),
        (await get("/_hamur/ping", { origin: "https://example.org" })).status,
      ]).toEqual([401, "new", 200])
    },
    {
      sources: {
        "public/private.txt": "private",
        "public/notice.txt": "notice",
        "server/index.ts": "",
        "server/ping.ts":
          'import { defineHandler } from "hamur/server"; export const ping = defineHandler({ route: "/_hamur/ping", method: "GET", handler: () => "pong" })',
      },
    },
  )
})

for (const fails of [false, true]) {
  test(`a module event and policy share one ${fails ? "failed" : "successful"} scan`, async () => {
    await withRunner(
      async ({ parts: { hamur }, write, notice, dispatch, settled, get }) => {
        const events = "shop/events.ts"
        let scans = 0
        hamur.hooks.hook("server:extend", () => {
          scans++
        })
        if (fails) hamur.templates.push(brokenTemplate)
        const errors: string[] = []
        const remove = addBuildLogSink({
          write({ msg }) {
            if (msg.includes("template failed")) errors.push(msg)
          },
        })
        try {
          await write(events, sources[events] + "\n")
          await write(policy, forbid)
          notice("app/pages/index.ts")
          dispatch(events, policy)
          await settled()
          expect([scans, errors.length, (await get("/read")).status]).toEqual([1, fails ? 1 : 0, 403])
        } finally {
          remove()
        }
      },
      { sources: protectedFile, config },
    )
  })
}

test("a module plugin still refuses the request after a page gets an invalid rule", async () => {
  await withRunner(
    async ({ parts: { hamur }, get, save }) => {
      const status = async () => (await get("/", { accept: "text/html" })).status
      expect(await status()).toBe(403)
      const routes = hamur.routes
      await save(added, 'export const meta = { rules: { nonsense: 1 } }; export default () => "added"')
      expect(await status()).toBe(403)
      expect(hamur.routes).toBe(routes)
    },
    {
      sources: {
        ...sources,
        "shop/guard.ts":
          'import { createError, definePlugin } from "hamur/app"; export default definePlugin(() => { throw createError({status:403, message:"refused"}) })',
      },
      config: config
        .replace("addAppEvents,", "addAppPlugin, addAppEvents,")
        .replace("setup() {", 'setup() { addAppPlugin(import.meta.dir + "/shop/guard.ts");'),
    },
  )
})

for (const event of [false, true]) {
  test(`a type template failure does not delay a forbid saved ${event ? "with an event" : "alone"}`, async () => {
    await withRunner(
      async ({ parts: { hamur }, get, write, notice, dispatch, settled }) => {
        expect((await get("/read")).status).toBe(200)
        kitState(hamur).typeTemplates.push({
          filename: "broken.d.ts",
          getContents() {
            throw new Error("type template failed")
          },
        })
        const logs: string[] = []
        const remove = addBuildLogSink({
          write({ msg }) {
            logs.push(msg)
          },
        })
        try {
          const events = "shop/events.ts"
          if (event) await write(events, sources[events] + "\n")
          await write(policy, forbid)
          notice("app/pages/index.ts")
          dispatch(...(event ? [events, policy] : [policy]))
          await settled()
          expect(logs.join("\n")).toContain("type template failed")
          expect((await get("/read")).status).toBe(403)
        } finally {
          remove()
        }
      },
      { sources: protectedFile, config },
    )
  })
}

test("a policy error reaches a connected script-free page immediately", async () => {
  await withRunner(
    async ({ client, save }) => {
      const messages: string[] = []
      const socket = {
        data: { bare: true, reload: String(client.reloadCount()) },
        send: (text: string) => messages.push(text),
      }
      client.open(socket)
      await save(policy, "permit (")
      client.close(socket)
      expect(messages.map((text) => JSON.parse(text).type)).toEqual(["reload", "overlay"])
    },
    { sources, config },
  )
})

const invalidRead =
  'import { read, param } from "hamur/app"; import { listShops } from "#server"; export const reads = { shops: read(listShops, {id:param("missing")}) }; export default () => "added"'

test("an invalid page read keeps the last server until the read is fixed", async () => {
  await withRunner(
    async ({ save, home, write }) => {
      const page = "app/pages/index.ts"
      await write(page, 'export default () => "edited home"')
      await save(added, invalidRead)
      expect(await home()).toContain(">home<")
      await save(added, clash)
      expect(await home()).toContain(">home<")
      await save(added, 'export default () => "added"')
      expect(await home()).toContain("edited home")
    },
    { sources: shops },
  )
})

test("a failed written template used by the server keeps the previous answer", async () => {
  await withRunner(
    async ({ parts: { hamur }, home, save }) => {
      const page = "app/pages/index.ts"
      expect(await home()).toContain("first contents")
      hamur.templates.push({ ...brokenTemplate, filename: "answer.json" })
      await save(added, 'export default () => "added"')
      await save(page, 'import answer from "../../.hamur/answer.json"; export default () => "edited " + answer.text')
      expect(await home()).toContain(">first contents<")
      hamur.templates.pop()
      await save(page, 'import answer from "../../.hamur/answer.json"; export default () => "fixed " + answer.text')
      expect(await home()).toContain("fixed first contents")
    },
    {
      sources: {
        ".hamur/answer.json": '{"text":"first contents"}',
        "app/pages/index.ts": 'import answer from "../../.hamur/answer.json"; export default () => answer.text',
      },
    },
  )
})

test("an unused template that failed is written again on the next save", async () => {
  await withRunner(async ({ parts: { hamur }, save, home }) => {
    let calls = 0
    hamur.templates.push({
      ...brokenTemplate,
      getContents() {
        if (++calls === 1) throw new Error("template failed")
        return "fixed"
      },
    })
    await save(added, 'export default () => "added"')
    await save("app/pages/index.ts", 'export default () => "changed"')
    expect(await home()).toContain(">changed<")
    expect(calls).toBe(2)
  })
})

test("a server crash cannot restart with incomplete page reads", async () => {
  await withRunner(
    async ({ get, save, home }) => {
      expect(await home()).toContain(">home<")
      await save(added, invalidRead)
      expect((await get("/crash")).status).toBe(500)
      const response = await get("/")
      expect(response.status).toBe(500)
      expect(await response.text()).toContain("HAMUR_E1500")
      await save(added, 'export default () => "added"')
      expect(await home()).toContain(">home<")
    },
    {
      sources: {
        ...shops,
        "server/index.ts": shops["server/index.ts"] + '\nexport { crash } from "./crash"',
        "server/crash.ts":
          'import { defineHandler } from "hamur/server"; export const crash = defineHandler({ route: "/crash", method: "GET", handler: () => process.exit(3) })',
      },
    },
  )
})

test("a failed template imported with ?raw keeps the previous server", async () => {
  const page = 'import answer from "../../.hamur/answer.txt?raw"; export default () => '
  await withRunner(
    async ({ parts: { hamur }, home, save, write }) => {
      expect(await home()).toContain(">first contents<")
      hamur.templates.push({ ...brokenTemplate, filename: "answer.txt" })
      await write("app/pages/index.ts", page + '"edited " + answer')
      await save(added, 'export default () => "added"')
      expect(await home()).toContain(">first contents<")
    },
    { sources: { ".hamur/answer.txt": "first contents", "app/pages/index.ts": page + "answer" } },
  )
})

test("the badge and get_errors report an incomplete scan until repair", async () => {
  const errors = spyOn(mcp, "createDevErrors")
  try {
    await withRunner(
      async ({ client, save }) => {
        const status = spyOn(client, "status")
        const store = errors.mock.results[0]!.value as ReturnType<typeof mcp.createDevErrors>
        await save(added, invalidRead)
        expect([status.mock.calls.at(-1)?.[0], (await store.list())[0]?.message]).toEqual([
          "failed",
          expect.stringContaining("HAMUR_E1500"),
        ])
        await save(added, 'export default () => "added"')
        expect([status.mock.calls.at(-1)?.[0], await store.list()]).toEqual(["ok", []])
      },
      { sources: shops },
    )
  } finally {
    errors.mockRestore()
  }
})
