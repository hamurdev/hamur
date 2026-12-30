import { expect, spyOn, test } from "bun:test"
import { join } from "node:path"
import { createApp } from "../../../../tests/utils/app.ts"
import { addWatchDir } from "../kit/dev.ts"
import { defineModule } from "../kit/module.ts"
import { addBuildLogSink } from "../log/index.ts"
import { DEV_PLUGINS_KEY } from "./bridge.ts"
import { writeDevBunfig } from "./bunfig.ts"
import { openDevConfig } from "./plan.ts"
import { runDev, type DevParts } from "./runner.ts"
import { baseline } from "./stamps.ts"
import * as virtual from "./virtual.ts"
import * as watch from "./watch.ts"

async function withRunner(
  run: (runner: {
    parts: DevParts
    notice(file: string): void
    dispatch(...files: string[]): void
    settled(): Promise<boolean>
    reloadCount(): number
    effects: string[]
  }) => Promise<void>,
  onArm?: () => void,
  srcDir = "app",
) {
  const cwd = process.cwd()
  const host = globalThis as Record<string, unknown>
  const plugins = host[DEV_PLUGINS_KEY]
  const app = await createApp({
    [`${srcDir}/pages/index.ts`]:
      srcDir === "."
        ? 'import record from "../records/old.json"; export default () => JSON.stringify(record)'
        : 'export default () => "home"',
    "app/documents/note.txt": "first",
    "app/icon.svg": "<svg></svg>",
    ".hamur/mail/old.json": "{}",
    "records/old.json": "{}",
  })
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
      notice: (file) => notice!(path(file)),
      dispatch: (...batch) => dispatch(batch.map(path)),
      settled: () => current("client.js"),
      reloadCount: (client.mock.results[0]!.value as virtual.DevVirtual).reloadCount,
      effects,
    })
  } finally {
    client.mockRestore()
    files.mockRestore()
    remove()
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
  const start = withRunner(
    async () => {},
    () => {
      throw new Error("watcher failed to start")
    },
  )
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
    undefined,
    ".",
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
    undefined,
    ".",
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
    undefined,
    ".",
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
  await withRunner(async ({ parts, notice, dispatch, settled, effects, reloadCount }) => {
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
      expect(reloadCount()).toBe(3)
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

test("a failed rescan releases its waiters and the next save still runs", async () => {
  await withRunner(async ({ notice, dispatch, settled, effects, reloadCount }) => {
    const update = spyOn(watch.FileSet.prototype, "update").mockRejectedValueOnce(new Error("rescan failed"))
    try {
      for (const file of ["app/documents/note.txt", "app/icon.svg"]) {
        notice(file)
        dispatch(file)
        await settled()
      }
      expect(update).toHaveBeenCalledTimes(1)
      expect(effects).toEqual(["app/documents/note.txt", "app/icon.svg", "Icon or image files changed"])
      expect(reloadCount()).toBe(1)
    } finally {
      update.mockRestore()
    }
  })
}, 30000)
