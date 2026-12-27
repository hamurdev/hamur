import { createContext } from "../build/context.ts"
import { build } from "../build/build.ts"
import type { RunnerOptions } from "../dev/runner-protocol.ts"

export async function buildTestApp(options: RunnerOptions, checkPreset?: (preset: string) => Promise<void>) {
  const { rootDir, mode, dotenv, overrides } = options
  const hamur = await createContext({ rootDir, mode, dotenv, overrides })
  try {
    if (checkPreset) await checkPreset(hamur.options.preset)
    if (options.storage === "memory") (await import("./memory-storage.ts")).useMemoryStorage(hamur)
    await build(hamur)
    if (!checkPreset) return
    const { preset, app, storage } = hamur.options
    return {
      preset,
      baseURL: app.baseURL,
      assetsDir: app.buildAssetsDir,
      mounts: Object.keys(storage),
      rootId: app.rootId,
    }
  } finally {
    await hamur.hooks.callHook("close")
  }
}
