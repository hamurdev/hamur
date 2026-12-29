import { scriptLoader } from "../scan/script-loader.ts"
import { existsSync, type Dirent } from "node:fs"
import { mkdir, readdir, rename, rm, stat, utimes } from "node:fs/promises"
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path"
import pkg from "../../package.json" with { type: "json" }
import { findConfigFile } from "../config/load.ts"
import { namedDirs } from "../dev/named-dirs.ts"
import { isInside, isProbeFile } from "../dev/watch.ts"
import { publicSources } from "../kit/assets.ts"
import { kitState } from "../kit/context.ts"
import type { TraceArgs } from "./trace.ts"
import { buildLogger } from "../log/index.ts"
import { moduleFiles } from "../kit/module.ts"
import { getPreset, presetSource } from "../presets/index.ts"
import type { HamurContext } from "./context.ts"
import { buildReads, scanFiles, type FileMatch } from "./build-reads.ts"
import type { OnDemandCall } from "./file-only.ts"
import { listFiles, type FileRules, type Listing } from "./list-files.ts"
import { fromRealPath, realPath } from "./paths.ts"
import type { PrecacheExclusion } from "./precache-exclude.ts"
import { vercelDeploymentId } from "./skew-protection.ts"
import { queryInputs } from "./query.ts"
import { serverAssetMounts } from "./server-assets.ts"
import { serverBundles } from "./server-bundles.ts"
import { workerInputs } from "./workers.ts"

/** What the build writes before the prerender, relative to `outputDir`. */
const OUTPUTS = ["public", "server", "server-edge", ".hamur-license.md"]
const KEEP = 10
const LOCKFILES = ["bun.lock", "bun.lockb", "package-lock.json", "yarn.lock", "pnpm-lock.yaml"]
const ROOT_FILES = ["package.json", "tsconfig.json", "jsconfig.json", "bunfig.toml", ".hamurignore"]
export const buildCacheDir = (cacheDir: string): string => join(cacheDir, "build")

interface StoredInputs {
  parts: Record<string, string>
  files: string[]
  inputs: Record<string, string>
  /** Each pattern the build listed files for, with what it found; paths are relative to `rootDir`. */
  matches: Array<{ match: FileMatch; found: string[] }>
  /** The real `rootDir` of a build whose output holds it, which restores only there. */
  root?: string
  /** The call of the stored server build that renders prerendered pages at request time; a page served as a file only needs it to be `null`. */
  onDemand: OnDemandCall | null
  precacheExclusion?: PrecacheExclusion
}

export interface BuildCache {
  key: string
  /** Extracts the archive into `outputDir` and sets `hamur.precacheExclusion` when every stored input hashes as before and the listed files are the stored ones; else says why not. */
  restore(): Promise<{ restored: true; onDemand: OnDemandCall | null } | { restored: false; reason: string }>
  store(metafiles: Array<Bun.BuildMetafile | undefined>, onDemand: OnDemandCall | null): Promise<void>
}

/** Whether `path` is `dir` or below it, also when a config joined the rest with `/` on Windows. */
const isUnder = (path: string, dir: string): boolean =>
  path.startsWith(dir) && ["", "/", sep].includes(path.slice(dir.length, dir.length + 1))

/**
 * A stable text of a config value: object keys sorted, a function by its source, a value with `toJSON` by what it returns, a path
 * under `rootDir` as `root:` and its rest, apart from any string. A function's closure is not seen, which is why the config files and the files they import are
 * inputs too.
 */
export function canonical(value: unknown, rootDir?: string, stack: object[] = []): string {
  if (value === undefined) return "undefined"
  if (typeof value === "string" && rootDir !== undefined && isUnder(value, rootDir))
    return `root:${JSON.stringify(value.slice(rootDir.length).split(sep).join("/"))}`
  if (value === null || typeof value === "boolean" || typeof value === "string") return JSON.stringify(value)
  if (typeof value === "number") return Number.isFinite(value) ? JSON.stringify(value) : String(value)
  if (typeof value === "bigint") return `${value}n`
  if (typeof value === "symbol") return String(value)
  if (typeof value === "function") return `fn:${JSON.stringify(Function.prototype.toString.call(value))}`
  if (value instanceof RegExp) return `re:${String(value)}`
  if (stack.includes(value)) return "cycle"
  stack.push(value)
  try {
    const toJSON = (value as { toJSON?: unknown }).toJSON
    if (typeof toJSON === "function") return `json:${canonical(toJSON.call(value), rootDir, stack)}`
    if (Array.isArray(value)) return `[${value.map((item) => canonical(item, rootDir, stack)).join(",")}]`
    if (value instanceof Map) {
      const entries = [...value].map(
        ([key, item]) => `${canonical(key, rootDir, stack)}:${canonical(item, rootDir, stack)}`,
      )
      return `map[${entries.toSorted().join(",")}]`
    }
    if (value instanceof Set)
      return `set[${[...value]
        .map((item) => canonical(item, rootDir, stack))
        .toSorted()
        .join(",")}]`
    if (ArrayBuffer.isView(value))
      return `bytes:${new Bun.CryptoHasher("sha256").update(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)).digest("hex")}`
    if (value instanceof ArrayBuffer) return `bytes:${new Bun.CryptoHasher("sha256").update(value).digest("hex")}`
    const record = value as Record<string, unknown>
    const keys = Object.keys(record).toSorted()
    const prototype: unknown = Object.getPrototypeOf(value)
    const name =
      prototype === Object.prototype || prototype === null
        ? ""
        : ((value as { constructor?: { name?: string } }).constructor?.name ?? "?")
    const own = keys.map((key) => `${JSON.stringify(key)}:${canonical(record[key], rootDir, stack)}`).join(",")
    return `${name}{${own}}${name && !keys.length ? String(value) : ""}`
  } finally {
    stack.pop()
  }
}

const sha256 = (data: string | Uint8Array): string => new Bun.CryptoHasher("sha256").update(data).digest("hex")

async function hashFile(file: string): Promise<string> {
  try {
    return sha256(await Bun.file(file).bytes())
  } catch {
    return ""
  }
}

async function hashFiles(files: Iterable<string>): Promise<Map<string, string>> {
  const list = [...new Set(files)]
  const hashes = new Map<string, string>()
  for (let start = 0; start < list.length; start += 64) {
    const batch = list.slice(start, start + 64)
    const values = await Promise.all(batch.map(hashFile))
    batch.forEach((file, index) => hashes.set(file, values[index]!))
  }
  return hashes
}

async function lockfileHash(rootDir: string): Promise<string> {
  for (let dir = rootDir; ; dir = dirname(dir)) {
    const found = LOCKFILES.map((name) => join(dir, name)).filter((file) => existsSync(file))
    if (found.length)
      return (await Promise.all(found.map(async (file) => `${basename(file)}:${await hashFile(file)}`))).join(",")
    if (dirname(dir) === dir) return ""
  }
}

/** The hashed parts of the key: each top-level config key, the preset, the mode, the build's env values, Bun's and Hamur's versions and the lockfile. */
export async function buildCacheKeyParts(hamur: HamurContext): Promise<Record<string, string>> {
  const { options } = hamur
  const parts: Record<string, string> = {}
  for (const name of Object.keys(options).toSorted())
    parts[`config.${name}`] = sha256(canonical((options as unknown as Record<string, unknown>)[name], options.rootDir))
  Object.assign(parts, {
    preset: sha256(canonical(getPreset(options.preset), options.rootDir)),
    mode: sha256(canonical(options.mode)),
    env: sha256(canonical(hamur.env, options.rootDir)),
    routes: sha256(canonical(hamur.routeFilter?.patterns ?? null)),
    bun: sha256(`${Bun.version}+${Bun.revision}`),
    hamur: sha256(pkg.version),
    lockfile: sha256(await lockfileHash(options.rootDir)),
