import { checkDirectories, realPathOf } from "../../build/paths.ts"
import type { Stats } from "node:fs"
import { lstat, readdir, rmdir, stat, unlink } from "node:fs/promises"
import { isAbsolute, join, relative, resolve, sep } from "node:path"
import { configFileOf, loadConfig } from "../../config/load.ts"
import { liveDevLock } from "../../dev/lock.ts"
import { buildLogger } from "../../log/index.ts"
import { CliError, defineCommand } from "../types.ts"
import { diagnostic } from "../../shared/diagnostics/index.ts"

const posix = (path: string): string => path.split(sep).join("/")
const isInside = (root: string, path: string): boolean => {
  const inside = relative(root, path)
  return inside !== "" && inside !== ".." && !inside.startsWith(".." + sep) && !isAbsolute(inside)
}

const missing = (error: unknown): boolean => (error as NodeJS.ErrnoException | undefined)?.code === "ENOENT"
const ignoreMissing = (error: unknown): undefined => {
  if (missing(error)) return undefined
  throw error
}

/**
 * Removes `path` and everything below it; a symbolic link is removed as a link and never followed. `expected` is the `lstat` of
 * `path` taken when it was checked: a directory whose device or inode differs when the walk reaches it stops the removal.
 */
export async function removeTree(path: string, expected?: Stats): Promise<void> {
  const stats = await lstat(path).catch(ignoreMissing)
  if (!stats) return
  if (expected && (stats.dev !== expected.dev || stats.ino !== expected.ino))
    throw new CliError("HAMUR_E0185", diagnostic("HAMUR_E0185", { path }))
  if (!stats.isDirectory()) {
    await unlink(path).catch(ignoreMissing)
    return
  }
  for (const name of (await readdir(path).catch(ignoreMissing)) ?? []) {
    const child = join(path, name)
    const childStats = await lstat(child).catch(ignoreMissing)
    if (!childStats) continue
    if (childStats.isDirectory()) await removeTree(child, childStats)
    else await unlink(child).catch(ignoreMissing)
  }
  await rmdir(path).catch(ignoreMissing)
}

export const cleanup = defineCommand({
  usage: "hamur cleanup [root] [--dry-run] [--debug]",
  positional: "root",
  loadsConfig: true,
  options: { "dry-run": { type: "boolean" }, debug: { type: "boolean" } },
  async run({ root, values, config: flags, out }) {
    const given = resolve(root)
    if (!(await stat(given).catch(() => undefined))?.isDirectory())
      throw new CliError("HAMUR_E0016", diagnostic("HAMUR_E0016", { rootDir: given }))
    let config
    try {
      config = await loadConfig({ rootDir: given, ...flags })
    } catch (error) {
      if (flags.configFile !== undefined || flags.set?.length) throw error
      buildLogger("hamur").warn(
        diagnostic(
          "HAMUR_W0198",
          diagnostic("HAMUR_W0198", { error: error instanceof Error ? error.message : String(error) }),
        ),
      )
      config = {
        rootDir: given,
        srcDir: join(given, "app"),
        serverDir: join(given, "server"),
        publicDir: join(given, "public"),
        configFile: (await configFileOf(given)) ?? null,
        layers: [],
        buildDir: join(given, ".hamur"),
        outputDir: join(given, ".output"),
        cacheDir: join(given, "node_modules/.cache/hamur"),
      }
    }
    const { rootDir, buildDir, outputDir, cacheDir } = config
    const shown = (path: string) => posix(relative(rootDir, path))

    const outputs = checkDirectories(config)
    const refuse = (dir: string, reason: string) =>
      new CliError("HAMUR_E0186", diagnostic("HAMUR_E0186", { dir, reason }))
    const running = await liveDevLock(buildDir)
    if (running) throw refuse(shown(buildDir), `hamur dev runs there (pid ${running.pid}); run hamur dev stop`)
    const found: Array<{ dir: string; stats: Stats }> = []
    const keys = isInside(outputDir, cacheDir)
      ? (["buildDir", "cacheDir", "outputDir"] as const)
      : (["buildDir", "outputDir", "cacheDir"] as const)
    for (const key of keys) {
      const dir = config[key]
      if (found.some((item) => item.dir === dir)) continue
      const stats = await lstat(dir).catch(ignoreMissing)
      if (stats?.isSymbolicLink()) throw refuse(shown(dir), "it is a symbolic link")
      if (!isInside(rootDir, dir) || !isInside(realPathOf(rootDir), realPathOf(dir)))
        throw refuse(dir, `it is outside ${rootDir}`)
      if (stats) found.push({ dir, stats })
    }
    const removed = found.filter(
      ({ dir }) => !found.some((other) => other.dir !== outputDir && isInside(other.dir, dir)),
    )
    if (!removed.length) {
      out.line("Nothing to clean")
      return 0
    }
    const dryRun = values["dry-run"] === true
    for (const { dir, stats } of removed) {
      if (dir === outputDir) {
        const current = await lstat(dir)
        if (current.dev !== stats.dev || current.ino !== stats.ino)
          throw new CliError("HAMUR_E0185", diagnostic("HAMUR_E0185", { path: dir }))
        const kept = (await readdir(dir))
          .filter((name) => !outputs.includes(name) && !removed.some((item) => item.dir === join(dir, name)))
          .sort()
        if (!dryRun) for (const name of outputs) await removeTree(join(dir, name))
        if (kept.length) {
          out.line(`Kept ${shown(dir)}: ${kept.join(", ")}`)
          continue
        }
        if (!dryRun) await rmdir(dir)
      } else if (!dryRun) await removeTree(dir, stats)
      out.line((dryRun ? "Would remove " : "Removed ") + shown(dir))
    }
    return 0
  },
})
