import type { BunPlugin } from "bun"
import { statSync, type BigIntStats } from "node:fs"
import { stat } from "node:fs/promises"
import { realPath } from "../build/paths.ts"

export interface ClientLoads {
  /** Records each file Bun's dev bundler loads; it must be the first plugin, since a plugin that answers a load hides it from the next. */
  plugin: BunPlugin
  has(file: string): boolean
  /** Makes sure that Bun loads the files it knows among `files` as they are now; resolves once Bun sent the update they are in, or gave up on them. */
  expect(files: string[], eager: boolean): Promise<void>
  /** Resolves once Bun's dev bundler has loaded no file for `ms`. */
  quiet(ms: number): Promise<void>
}

const CHECK_MS = 100
/** Without `development.hmr`, or with no bundle yet, Bun loads nothing until a page asks. */
const MAX_UNANSWERED = 50

const stampOf = (info: BigIntStats) => `${info.ino}:${info.mtimeNs}:${info.size}`

export function createClientLoads(
  writeTick: () => Promise<string>,
  isPage?: (path: string) => boolean,
  onUpdate?: () => void,
): ClientLoads {
  const loaded = new Map<string, string>()
  // True only for saves that preceded the tick in flight.
  const pending = new Map<string, boolean>()
  let lastLoad = -Infinity
  let running: Promise<void> | undefined
  let tick: { file: string; notify: () => void } | undefined

  const isLoaded = async (file: string): Promise<boolean> => {
    const info = await stat(file, { bigint: true }).catch(() => undefined)
    return !info || loaded.get(file) === stampOf(info)
  }

  async function waitForTick(file: string, eager: boolean): Promise<void> {
    for (let checks = 0; checks < MAX_UNANSWERED && !pending.size; checks++) {
      // Subscribe before reading the stamp: the tick can load while stat is pending.
      const { promise, resolve } = Promise.withResolvers<void>()
      if (eager) tick = { file, notify: resolve }
      if (await isLoaded(file)) break
      const timer = setTimeout(resolve, CHECK_MS)
      await promise
      clearTimeout(timer)
    }
    tick = undefined
  }

  async function run(eager: boolean): Promise<void> {
    let probe: string | undefined
    let unanswered = 0
    let read = false
    let first = eager
    while (pending.size) {
      // The client often loaded the save before the watcher delivered its batch.
      if (!first) await Bun.sleep(CHECK_MS)
      const checked = probe && (await isLoaded(probe))
      if (checked) {
        probe = undefined
        await Bun.sleep(CHECK_MS)
      }
      for (const file of pending.keys()) {
        if (await isLoaded(file)) read = true
        // Bun read a later batch without this file. It has left the client graph.
        else if (checked && pending.get(file)) loaded.delete(file)
        else continue
        pending.delete(file)
      }
      if (first) {
        first = false
        if (pending.size) continue
      }
      if (unanswered++ >= MAX_UNANSWERED) pending.clear()
      if (pending.size && !probe) {
        for (const file of pending.keys()) pending.set(file, true)
        probe = realPath(await writeTick())
      } else if (!pending.size && read) {
        // Bun reads the next batch after sending this update, so the tick's load marks its end.
        read = false
        await waitForTick(realPath(await writeTick()), eager)
        onUpdate?.()
      }
    }
  }

  return {
    plugin: {
      name: "hamur-client-loads",
      setup(build) {
        build.onLoad({ filter: /^(?!.*[\\/]node_modules[\\/])/, namespace: "file" }, ({ path }) => {
          lastLoad = performance.now()
          const info = statSync(path, { bigint: true, throwIfNoEntry: false })
          if (info) {
            const file = realPath(path)
            loaded.set(file, stampOf(info))
            if (tick?.file === file) tick.notify()
          } else if (loaded.has(path) && isPage?.(path)) {
            // Bun reloads the deleted page before the generated routes stop importing it. Leave the
            // open page to the route reload. A real import in a new document must still fail.
            const message = JSON.stringify("Cannot find page " + path)
            return { loader: "js", contents: `import.meta.__hamurRemovedPage = true; throw new Error(${message});` }
          }
          return undefined
        })
      },
    },
    has: (file) => loaded.has(realPath(file)),
    async quiet(ms) {
      for (let wait = lastLoad + ms - performance.now(); wait > 0; wait = lastLoad + ms - performance.now())
        await Bun.sleep(wait)
    },
    expect(files, eager) {
      for (const file of files.map(realPath)) if (loaded.has(file)) pending.set(file, false)
      return (running ??= run(eager).finally(() => (running = undefined)))
    },
  }
}
