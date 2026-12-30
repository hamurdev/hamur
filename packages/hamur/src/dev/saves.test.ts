import { expect, spyOn, test } from "bun:test"
import { join } from "node:path"
import { createApp } from "../../../../tests/utils/app.ts"
import { globState } from "../build/glob.ts"
import { kitState } from "../kit/context.ts"
import { addWatchDir } from "../kit/dev.ts"
import { defineModule } from "../kit/module.ts"
import { addBuildLogSink } from "../log/index.ts"
import { DEV_PLUGINS_KEY } from "./bridge.ts"
import { writeDevBunfig } from "./bunfig.ts"
import { openDevConfig } from "./plan.ts"
import { runDev, SHELL_ROUTE, type DevParts, type DevSocketsData } from "./runner.ts"
import { baseline } from "./stamps.ts"
import * as virtual from "./virtual.ts"
import * as watch from "./watch.ts"

async function withRunner(
  run: (runner: {
    parts: DevParts
    home(onRequest?: () => void): Promise<string>
    client: virtual.DevVirtual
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
    await run({
      parts,
      async home(onRequest) {
        server ??= Bun.serve<DevSocketsData>({
          port: 0,
          hostname: "127.0.0.1",
          routes: { [SHELL_ROUTE]: new Response("<html></html>") },
          async fetch(request, host) {
            onRequest?.()
            return (await parts!.fetch(request, host)) ?? new Response(null, { status: 404 })
          },
        })
        return (await fetch(server.url, { headers: { accept: "text/html" } })).text()
      },
      client: client.mock.results[0]!.value as virtual.DevVirtual,
      write: app.write,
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
    expect(effects).toEqual([page])
    await save('export default () => "added"')
    expect(hamur.routes.map((route) => route.path)).toContain("/added")
    expect(effects).toEqual([page, page, "Files added or removed", "reload"])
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
