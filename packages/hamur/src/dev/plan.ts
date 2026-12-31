import { checkDirectories, fromRealPath } from "../build/paths.ts"
import { basename, dirname, resolve, sep } from "node:path"
import { targetDefines } from "../build/defines.ts"
import { loadEnv } from "../build/env.ts"
import { sourceDirs } from "../build/layers.ts"
import { isPackageSpecifier, scanImports } from "../config/imports.ts"
import { openConfig, type OpenConfig } from "../config/load.ts"
import type { ResolvedConfig } from "../config/types.ts"
import { moduleFiles } from "../kit/module.ts"
import { buildLogger } from "../log/index.ts"
import { devBunfigText } from "./bunfig.ts"
import type { DevPlan, RunnerOptions } from "./runner-protocol.ts"
import { addNames, fileStamps, knownNames, restartFiles, rootRestartNames, type FileStamps } from "./stamps.ts"
import { isWatched } from "./watch-paths.ts"
import { usesDevCertificate } from "./tls.ts"

/** The `[serve.static] define` of the dev bunfig: what the dev client bundle inlines, read from `source` as the env. */
export async function devBunfigDefines(
  config: ResolvedConfig,
  source: Record<string, string | undefined>,
): Promise<Record<string, string>> {
  return targetDefines(config, await loadEnv(config, source), "client")
}

async function configSources({ config, files }: OpenConfig) {
  const roots = [config.rootDir, ...config.layers.map((layer) => layer.rootDir)]
  const appPath = fromRealPath(roots)
  const imports = new Set<string>()
  for (const file of files) {
    if (file.split(sep).includes("node_modules")) continue
    for (const { kind, path } of await scanImports(file)) {
      if (kind !== "import-statement" || (isPackageSpecifier(path) && !path.startsWith("#"))) continue
      try {
        const target = appPath(Bun.resolveSync(path, dirname(file)))
        if (isWatched(target, roots)) imports.add(target)
      } catch {
        // A type-only import can be absent at runtime.
      }
    }
  }
  return { imports: [...imports], modules: moduleFiles(config.modules).map(appPath) }
}

/** A dev start's config, read once: the plan is made of it, then the runner's context. */
export interface DevStart {
  config: OpenConfig
  imports: string[]
  names: Map<string, Set<string>>
  /** The files that restart the runner, as they were before it read them. */
  files: FileStamps
}

/**
 * Reads the config in this process, whose `process.env` then holds the variables of the dotenv files the defines read. `known` was
 * taken before this process started; a layer's or module's file it lacks was first named by this config, and is taken now.
 */
export async function openDevConfig(options: RunnerOptions, known: FileStamps): Promise<DevStart> {
  const rootDir = resolve(options.rootDir)
  const config = await openConfig({
    rootDir,
    dev: true,
    dotenv: options.dotenv,
    mode: options.mode,
    overrides: options.overrides,
    configFile: options.configFile,
    set: options.set,
    logLevel: options.logLevel,
    debug: options.debug,
    command: options.command,
  })
  checkDirectories(config.config)
  const { imports, modules } = await configSources(config)
  const names = knownNames(options, rootDir)
  for (const layer of config.config.layers) addNames(names, layer.rootDir, rootRestartNames())
  for (const { srcDir } of sourceDirs(config.config)) addNames(names, srcDir, ["env.ts"])
  for (const file of imports) addNames(names, dirname(file), [basename(file)])
  const named = [...restartFiles(names, options, rootDir), ...modules]
  const met = await fileStamps(named.filter((file) => !Object.hasOwn(known, file)))
  const files = Object.fromEntries(named.map((file) => [file, known[file] ?? met[file]!]))
  return { config, imports, names, files }
}

export async function devPlan(
  options: RunnerOptions,
  { config: { config }, names, files }: DevStart,
): Promise<DevPlan> {
  const rootDir = resolve(options.rootDir)
  const { devServer, server } = config
  return {
    buildDir: config.buildDir,
    bunfig: await devBunfigText(rootDir, await devBunfigDefines(config, process.env)),
    restartOn: Object.fromEntries([...names].map(([dir, files]) => [dir, [...files]])),
    files,
    baseURL: config.app.baseURL,
    host: options.host ?? devServer.host,
    port: options.port ?? devServer.port,
    open: devServer.open,
    mcp: devServer.mcp,
    https: options.https === true || !!devServer.https,
    certificate: usesDevCertificate(devServer.https, options.https),
    builtProtocols: server.http2 === true || server.http3 === true,
    ...(options.debug ? {} : { logLevel: buildLogger().level }),
  }
}
