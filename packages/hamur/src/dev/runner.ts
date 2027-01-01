import { statSync } from "node:fs"
import { stat } from "node:fs/promises"
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { importsPlugin } from "../build/imports.ts"
import { loaderGuard, preprocessorGuard } from "../build/assets.ts"
import { pageScriptChanged, queryDependents, queryGuard } from "../build/query.ts"
import { isIconName } from "../build/icons.ts"
import { isMetadataImageName } from "../build/metadata-images.ts"
import { runDevAnalyze } from "./analyze.ts"
import { createContext, rescanSources, scanTools, type DevChange, type HamurContext } from "../build/context.ts"
import { chainSignatures, doorRoots, doorTable, serverRootOrder } from "../build/functions.ts"
import { refreshGraphQL } from "../build/graphql.ts"
import { globDirs, globState, refreshGlobs } from "../build/glob.ts"
import { importCaseChanged } from "../build/import-case.ts"
import { dropCachedTransforms, enableInspect, inspectStoreOf, withTransforms } from "../build/transforms.ts"
import { serverOnlyFile } from "../build/import-guard.ts"
import { adapterContext, defines, DoorImportError, placedHooks, serverOnlyGuard } from "../build/shared.ts"
import { publicPath } from "../build/asset-name.ts"
import { fileLibraries, libraryPlugins } from "../build/island-plugins.ts"
import { islandOfFile, standaloneHydrateChanged } from "../build/islands.ts"
import { peerPlugin } from "../build/peers.ts"
import { hasNoPages, pagesDirs, pagesLabel, publicDirs, REMOVED_APP_CONFIG_FILES, sourceDirs } from "../build/layers.ts"
import { routeTableFile } from "../build/route-table.ts"
import { fromRealPath } from "../build/paths.ts"
import { REROUTE_FILES } from "../build/modules/reroute.ts"
import { ROUTER_OPTIONS_FILES } from "../build/modules/router-options.ts"
import { SEARCH_CODEC_FILES } from "../build/modules/search-codec.ts"
import { TRANSPORT_FILES } from "../build/transport.ts"
import { typegen } from "../build/typegen.ts"
import { compileAuthz, PolicyError } from "../build/authz.ts"
import { writePageTypes } from "../build/typegen-pages.ts"
import { createDevPageStyles } from "../build/page-styles.ts"
import { refreshServerOnlyPages, serverPageFiles } from "../build/server-only-pages.ts"
import {
  DEPENDENCY_FILES,
  dotenvFiles,
  inspectorUrl,
  RESTART_EXIT_CODE,
  runnerReader,
  startFailure,
  supervisorSink,
  tellSupervisor,
  type RunnerOptions,
} from "./runner-protocol.ts"
import type { DevStart } from "./plan.ts"
import { changedSince, rootRestartNames } from "./stamps.ts"
import { wasSet } from "../config/explicit.ts"
import { shownPath } from "../config/errors.ts"
import { loadRedirects, redirectsFile } from "../config/redirects.ts"
import { HamurError } from "../app/error.ts"
import { moduleFiles } from "../kit/module.ts"
import { bindPlugins, kitState } from "../kit/context.ts"
import { addBuildLogSink, buildLogger, createConsoleSink, readLogEnv, toWire, useColor } from "../log/index.ts"
import { metaLiteralsChanged } from "../scan/page-meta.ts"
import { middlewareFiles, pageReadsChanged, readsHotStep, resolvedReads } from "../build/page-reads.ts"
import { shellMetaChanged } from "../build/shell-meta.ts"
import { unusedLayouts } from "../scan/layouts.ts"
import { diagnostic as link } from "../shared/diagnostic-link.ts"
import { HAMUR_W1228 } from "../shared/diagnostics/build/HAMUR_W1228.ts"
import { diagnostic, DiagnosticError } from "../shared/diagnostics/index.ts"
import type { RouteRecord } from "../scan/types.ts"
import { startUpdateCheck } from "./update-check.ts"
import pkg from "../../package.json" with { type: "json" }
import { publicFileGuard, publicFileHeaders } from "./public-guard.ts"
import { readEnvValues } from "../build/env.ts"
import { setEnvValues } from "../runtime/env.ts"
import { startOrigin } from "../runtime/public-path.ts"
import { qrLines } from "../cli/qr.ts"
import { serveError } from "../presets/bun-error.ts"
import { welcomePage } from "./welcome.ts"
import { tryDecodeSegment } from "../router/pattern.ts"
import { stripBase } from "../shared/url.ts"
import { inspectResponse } from "./inspect.ts"
import { devRouteTable, matchDevRoute, rendersNone, routesResponse } from "./routes.ts"
import { openInEditorResponse } from "./editor.ts"
import { cronSchedules } from "../build/modules/server-entry.ts"
import { CRON_PATH } from "../server/cron-endpoint.ts"
import { REVALIDATE_PATH } from "../server/revalidate-endpoint.ts"
import { SYNCED_PATH } from "../server/synced-state.ts"
import { requestMatcher } from "../shared/route-match.ts"
import { createServerRouter, type LazyServerRoute } from "../server/routes.ts"
import { isTaskPath } from "../server/task-endpoint.ts"
import { createNonce } from "../server/csp.ts"
import { createDevAssets } from "./assets.ts"
import { hasPublicFile, publicSources } from "../kit/assets.ts"
import {
  devHandlerFiles,
  loadDevHandlers,
  matchesRoute,
  matchingHandlers,
  serveDevHandler,
  type DevHandlerEntry,
} from "./dev-handlers.ts"
import { serveIcon } from "./icons.ts"
import { importMapExternals } from "../build/import-map.ts"
import { DEV_PLUGINS_KEY } from "./bridge.ts"
import { LOGS_ENDPOINT, OPEN_IN_EDITOR_PATH, OVERLAY_ENDPOINT, openInEditorEndpoint } from "../runtime/overlay.ts"
import { createLogBuffer, createLogWriter, logsResponse } from "./logs.ts"
import { createDevErrors, DEV_MCP_PATH, devMcpResponse, devMcpTools } from "./mcp.ts"
import { createDevProcesses } from "./processes.ts"
import { createDevReads } from "./reads.ts"
import { devEventMessage } from "../shared/dev-channel.ts"
import {
  bundleLoader,
  codeFrame,
  OVERLAY_HOOK_SCRIPT,
  overlayResponse,
  serverOverlayInfo,
  withOverlay,
} from "./overlay.ts"
import { createConsoleForwarder } from "./console.ts"
import { createHydrationPrinter } from "./hydration.ts"
import { openUrl } from "../cli/open.ts"
import { isWildcardHost, ListenError, networkUrls, serveOnPort } from "./listen.ts"
import { CLEAR_TERMINAL, openTarget, readShortcuts, shortcutsEnabled } from "./shortcuts.ts"
import {
  bare,
  blockedHost,
  blockedHostResponse,
  crossSiteResponse,
  isCrossSite,
  isLoopback,
  type HostOptions,
} from "./hosts.ts"
import {
  createDevDataGuard,
  createDevToken,
  DEV_TOKEN_ENV,
  DEV_TOKEN_PARAM,
  withoutDevCookie,
  type DevSelection,
} from "./dev-data.ts"
import { devCertDir, devTls, usesDevCertificate } from "./tls.ts"
import { createSeen, rewriteInPlace } from "./rewrite.ts"
import { warmClient, warmPaths, type WarmupOptions } from "./warmup.ts"
import { createClientLoads } from "./client-loads.ts"
import { createSourceCss } from "./source-css.ts"
import { createPublicPatches } from "./public-patches.ts"
import { namedDirs, unreadWarner, warnMissing } from "./named-dirs.ts"
import { createSsrWorkers, ssrBuildConfig, type DevSocket, type DevSocketData } from "./ssr.ts"
import { WHOLE_BUILD } from "./units.ts"
import { createDevVirtual, RELOAD_ENDPOINT, type ReloadSocket, type ReloadSocketData } from "./virtual.ts"
import { createDevServiceWorker } from "./service-worker.ts"
import { createDevWorkers } from "./web-workers.ts"
import { ignoreOf } from "../scan/ignore.ts"
import { EVENTS_FILES } from "../scan/events.ts"
import {
  batchScans,
  changedBetween,
  existingDirs,
  FileSet,
  snapshotFiles,
  watchFileList,
  watchFiles,
  wslPollNotice,
  type Watcher,
} from "./watch.ts"
import { isInside, isWatched } from "./watch-paths.ts"
import { cssModulesPlugin } from "../build/css-modules.ts"
import { markdownPagePlugin } from "../build/markdown-pages.ts"
import { slashPath } from "../shared/slash-path.ts"

const ROUTES_PATH = "/_hamur/routes"
/** `createDevMiddleware`: what `fetch` answers, with 503, once a restart file changed. */
const STALE_MESSAGE = "The Hamur config changed; restart the host"
const INSPECT_PATH = "/_hamur/inspect"

export const SHELL_ROUTE = "/_hamur/shell"
const CLIENT_SCRIPT = /\/_bun\/client\/[^"]+\.js/
const CLIENT_TAGS = /<link\b[^>]*>|<script\b[^>]*>[\s\S]*?<\/script>/g

const BUILD_ERROR_STAMP = "build-error"
/** Bun 1.4.4's page never clears a plugin error (a vue or svelte compile error), so it would not reload after the fix on its own. */
const ERROR_PAGE_RELOAD = `<script>new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + ${JSON.stringify(`${RELOAD_ENDPOINT}?stamp=${BUILD_ERROR_STAMP}`)}).onmessage = (event) => { try { if (JSON.parse(event.data).type === "reload") location.reload(); } catch {} };</script>`

const SERVER_ONLY = /\.server\.[cm]?[jt]sx?$/
const DATA_FILE = /\.(?:json5?|jsonc|toml|ya?ml|xml|txt|text|md|markdown)$/

const WATCH_ARM_MS = 3_000
/** How long a server rebuild waits for Bun's dev bundler to send an open page the update of the same save. */
const CLIENT_FIRST_MS = 5_000
/** The unit store builds in the background once Bun's dev bundler has loaded nothing for this long. */
const CLIENT_QUIET_MS = 2_000

const log = (line: string) => buildLogger("hamur").info(line)

/** True for `hamur.config.*` and `bunfig.toml` in the root or a layer root, and for a dependency file in `rootDir`; `configDir` is a root whose `hamur.config.*` `--config` replaced. */
export function isRestartFile(file: string, rootDir: string, rootDirs: Set<string>, configDir?: string): boolean {
  const dir = dirname(file)
  const name = basename(file)
  return (
    (rootDirs.has(dir) && rootRestartNames(dir !== configDir).includes(name)) ||
    (dir === rootDir && DEPENDENCY_FILES.has(name))
  )
}

function pageFiles(routes: RouteRecord[], files = new Set<string>()): Set<string> {
  for (const route of routes) {
    files.add(route.file)
    pageFiles(route.children, files)
  }
  return files
}

function shellHtml(): string {
  return `<!doctype html>\n<html>\n  <head><meta charset="utf-8" /></head>\n  <body>\n    <div id="__hamur"></div>\n    <script type="module" src="./virtual/client-entry.ts"></script>\n  </body>\n</html>\n`
}

function isLoopbackBind(hostname: string | undefined): boolean {
  const name = bare(hostname ?? "localhost")
  return name === "localhost" || name.endsWith(".localhost") || isLoopback(name)
}

function commonDir(dirs: string[]): string {
  const [first = [], ...rest] = dirs.map((dir) => dir.split(sep))
  let length = first.length
  for (const parts of rest) {
    let i = 0
    while (i < length && i < parts.length && parts[i] === first[i]) i++
    length = i
  }
  return first.slice(0, length).join(sep) || sep
}

/** Hamur's sockets carry `hamur: true`, so a host server that also upgrades its own can tell them apart (`createDevMiddleware`). */
export type DevSocketsData = (DevSocketData | ReloadSocketData) & { hamur: true }

/** The dev server's parts: `hamur dev` serves them itself, `createDevMiddleware` hands them to a host `Bun.serve`. */
export interface DevParts {
  hamur: HamurContext
  shell: Bun.HTMLBundle
  /** `undefined` after an upgrade, `null` to leave the request to the host. */
  fetch(incoming: Request, server: Bun.Server<DevSocketsData>): Promise<Response | null | undefined>
  websocket: Bun.WebSocketHandler<DevSocketsData>
  close(): Promise<void>
}

export interface RunDevHooks {
  /** `createDevMiddleware`: no server, port, signals, shortcuts or supervisor, and a restart file marks the parts stale. */
  embedded?: boolean
  /** Called as the runner's own SIGINT and SIGTERM handlers take over. */
  onSignals?(): void
}

export async function runDev(options: RunnerOptions, start: DevStart, hooks: RunDevHooks = {}): Promise<DevParts> {
  /** What the run added to the process, taken back by its `close` or by a start that failed. */
  const added: (() => void)[] = []
  const cleanupFailed = (failure: unknown) =>
    buildLogger("hamur").error(`dev cleanup failed: ${failure instanceof Error ? failure.message : "unknown error"}`)
  const release = () => {
    for (const remove of added.splice(0)) {
      try {
        remove()
      } catch (error) {
        cleanupFailed(error)
      }
    }
  }
  const startup: { close?: DevParts["close"] } = {}
  try {
    return await startDev(options, start, hooks, added, release, startup)
  } catch (error) {
    try {
      await startup.close?.()
    } catch (failure) {
      cleanupFailed(failure)
    } finally {
      release()
    }
    throw error
  }
}

async function startDev(
  options: RunnerOptions,
  { config, imports, files: restartFiles }: DevStart,
  { embedded = false, onSignals }: RunDevHooks,
  added: (() => void)[],
  release: () => void,
  startup: { close?: DevParts["close"] },
): Promise<DevParts> {
  const startedAt = Date.now()
  const devToken = process.env[DEV_TOKEN_ENV] || createDevToken()
  delete process.env[DEV_TOKEN_ENV]
  /** Hamur's own errors print their message; anything else, and everything with `--debug`, its stack. */
  const report = (error: unknown) => {
    const known = error instanceof DiagnosticError || error instanceof HamurError
    if (error instanceof Error && known && !options.debug) buildLogger("hamur").error(error.message)
    else buildLogger().error(error)
  }
  const reader = runnerReader(options)
  const hamur = await createContext({
    config,
    rootDir: options.rootDir,
    dev: true,
    debug: options.debug,
    onHooks(hooks) {
      startup.close = () => hooks.callHook("close")
    },
  })
  let stale = false
  if (kitState(hamur).restartRequested) {
    log("restart requested by a module")
    if (!embedded) {
      await hamur.hooks.callHook("close").catch(report)
      process.exit(RESTART_EXIT_CODE)
    }
    log(STALE_MESSAGE)
    stale = true
  }
  if (options.storage === "memory") (await import("../test/memory-storage.ts")).useMemoryStorage(hamur)
  for (const error of [...(hamur.graphql?.errors ?? []), ...(hamur.graphql?.operationErrors ?? [])])
    buildLogger("hamur").error(String(error))
  if (options.debug || hamur.options.devServer.inspect) enableInspect(hamur)
  const { rootDir, srcDir, buildDir, app } = hamur.options
  const devDir = join(buildDir, "dev")
  const layered = sourceDirs(hamur.options)
  const publicFolders = publicDirs(hamur.options)
  const rootDirs = new Set([rootDir, ...hamur.options.layers.map((layer) => layer.rootDir)])
  const ignoreRules = ignoreOf(hamur.options)
  const reloadConfigFiles = new Set(
    layered.flatMap((dirs) =>
      [...TRANSPORT_FILES, ...SEARCH_CODEC_FILES, ...REROUTE_FILES, ...ROUTER_OPTIONS_FILES].map((name) =>
        join(dirs.srcDir, name),
      ),
    ),
  )
  const routeTable = routeTableFile(hamur.options)
  const documentDirs = layered.map((dirs) => join(dirs.srcDir, "documents"))
  const middlewareDirs = layered.map((dirs) => join(dirs.srcDir, "middleware"))
  const structure = new FileSet([
    ...layered.flatMap((dirs) => [
      ...pagesDirs(hamur.options, dirs.srcDir),
      join(dirs.srcDir, "params"),
      resolve(dirs.srcDir, hamur.options.dir.layouts),
      join(dirs.srcDir, "documents"),
      join(dirs.srcDir, "plugins"),
      join(dirs.srcDir, "components"),
      join(dirs.srcDir, "islands"),
      join(dirs.srcDir, "server-islands"),
      join(dirs.serverDir, "index.ts"),
      join(dirs.serverDir, "utils"),
      join(dirs.serverDir, "graphql"),
      join(dirs.serverDir, "assets"),
      join(dirs.serverDir, "tasks"),
      join(dirs.serverDir, "listeners"),
      ...EVENTS_FILES.map((name) => join(dirs.serverDir, name)),
    ]),
    ...publicFolders,
    ...layered.flatMap((dirs) =>
      hamur.adapter.extensions.flatMap((extension) => [
        join(dirs.srcDir, `app${extension}`),
        join(dirs.srcDir, `error${extension}`),
      ]),
    ),
    ...reloadConfigFiles,
    ...layered.flatMap((dirs) => REMOVED_APP_CONFIG_FILES.map((name) => join(dirs.srcDir, name))),
    routeTable,
  ])
  await structure.scan()
  // of app/components a scan finds only .server and .client files, and all of content/
  const componentDirs = layered.map((dirs) => join(dirs.srcDir, "components"))
  const unscanned = (path: string) =>
    componentDirs.some((dir) => isInside(path, dir) && !isInside(path, join(dir, "content"))) &&
    extname(path) !== "" &&
    !/\.(?:server|client)\.[^.]+$/.test(path)
  const moduleEventFiles = new Set(kitState(hamur).appEvents.map(({ file }) => file))
  // Compared with the files once the watcher reports: a save made while the server starts must not be missed.
  const modulePolicyDirs = kitState(hamur).policies.map(({ dir }) => dir)
  const startPaths = [
    ...rootDirs,
    ...publicFolders,
    ...kitState(hamur).watchFiles,
    ...moduleEventFiles,
    ...modulePolicyDirs,
  ]
  const named = namedDirs(kitState(hamur).watchDirs, [
    hamur.options.outputDir,
    hamur.options.buildDir,
    hamur.options.cacheDir,
  ])
  const extras = { named, unread: unreadWarner(rootDir) }
  const ignored = (file: string, directory?: boolean) => ignoreRules.ignored(file, directory)
  const startFiles = await snapshotFiles(startPaths, ignored, extras)
  await publicSources(hamur)
  const devHandlers = await loadDevHandlers(hamur)

  const appPath = fromRealPath(rootDirs)
  const clientLoads = createClientLoads(
    () => virtual.tick(),
    (file) => pageFiles(hamur.routes).has(appPath(file)),
    () => virtual.sendPolicyError(),
  )
  const expectLoads = (files: string[], eager = false): Promise<void> =>
    hamur.options.devServer.hmr ? clientLoads.expect(files, eager).catch(report) : Promise.resolve()
  const virtual = createDevVirtual(
    hamur,
    devDir,
    (message) => forwardConsole(message),
    (message) => printHydration(message),
    expectLoads,
    async (script) => {
      // A connecting page can ask while the client entry still imports a deleted route.
      // Fetching the shell then makes Bun rebuild and hot-send the entire broken graph.
      await settled()
      const answer = shellUrl && (await fetch(shellUrl, own))
      const current = answer?.ok ? CLIENT_SCRIPT.exec(await answer.text())?.[0] : undefined
      return current === undefined || current === script
    },
  )
  kitState(hamur).devChannel.broadcast = virtual.broadcast
  const assets = createDevAssets(hamur)
  const sourceCss = await createSourceCss(join(devDir, "source-css.css"))
  const buildWarnings: string[] = []
  const guard = serverOnlyGuard(hamur, "client")
  const warn = (message: string) => {
    buildWarnings.push(message)
    buildLogger("hamur").warn(message)
  }
  const clientPlugins = [
    assets.query,
    assets.wasm,
    assets.plugin,
    ...withTransforms(
      hamur,
      "client",
      [
        ...importMapExternals(hamur),
        guard.plugin,
        virtual.plugin,
        markdownPagePlugin(hamur, "client"),
        ...[
          cssModulesPlugin(hamur, "client"),
          ...libraryPlugins(hamur, (adapter) => adapterContext(hamur, "client", true, adapter)),
          ...hamur.options.build.plugins,
          ...kitState(hamur).clientPlugins,
        ].map(sourceCss.wrap),
        peerPlugin(hamur, { target: "browser", define: defines(hamur, "client") }, true),
        importsPlugin(hamur.options.rootDir),
        preprocessorGuard(),
        loaderGuard(hamur),
        queryGuard(hamur),
      ],
      assets.url,
      { guard, warn, readsHot: readsHotStep(hamur) },
    ),
  ]
  const host = globalThis as Record<string, unknown>
  const previous = host[DEV_PLUGINS_KEY]
  const plugins = placedHooks(hamur, bindPlugins(hamur, [clientLoads.plugin, ...clientPlugins]), "client")
  host[DEV_PLUGINS_KEY] = plugins
  added.push(() => {
    if (host[DEV_PLUGINS_KEY] !== plugins) return
    if (previous === undefined) delete host[DEV_PLUGINS_KEY]
    else host[DEV_PLUGINS_KEY] = previous
  })
  const webWorkers = createDevWorkers(hamur, clientPlugins)
  const serviceWorker = createDevServiceWorker(hamur, clientPlugins)
  const serverFirst = [assets.serverQuery, assets.serverWasm, assets.serverPlugin]
  const pageStyles = createDevPageStyles(
    hamur,
    (_, entrypoints, styles) => ({
      ...ssrBuildConfig(hamur, devDir, serverFirst, assets.serverUrl, styles),
      entrypoints,
    }),
    report,
  )
  await pageStyles.refresh()
  await virtual.write()

  const shellFile = join(devDir, "index.html")
  await Bun.write(shellFile, shellHtml())
  const shell = (await import(shellFile)).default

  const logs = createLogBuffer()
  added.push(addBuildLogSink({ write: (record) => logs.add(toWire(record)) }))
  const logEnv = readLogEnv(process.env)
  const logFormat = logEnv.format === undefined ? "pretty" : logEnv.format
  const plain = options.format === "agent"
  const printer =
    options.format === "jsonl"
      ? supervisorSink
      : logFormat === false
        ? undefined
        : createConsoleSink(logFormat, {
            out: !plain && useColor(process.stdout.isTTY, process.env),
            err: !plain && useColor(process.stderr.isTTY, process.env),
          })
  const writeLog = createLogWriter(logs, printer, logFormat === "pretty" && options.format !== "jsonl")
  const printHydration = createHydrationPrinter(writeLog)
  const publicPatches = createPublicPatches(
    () => rebuildServer("runtime config edited"),
    () => ssr.servingPatchVersion(),
  )
  /** The last server build failed on a name a door lacks, so the old worker's stubs must not answer. */
  let doorFailure: Error | undefined
  /** The last server rebuild's error while an older generation still serves (`get_errors`). */
  let rebuildFailure: Error | undefined
  const devErrors = createDevErrors(rootDir, () => rebuildFailure ?? ssr.startupError())
  const devReads = createDevReads()
  const ssr = createSsrWorkers(
    hamur,
    devDir,
    serverFirst,
    writeLog,
    () => buildWarnings,
    assets,
    publicPatches.snapshot,
    {
      inspector: options.inspect,
      cpuProf: options.cpuProf,
      onBrkSpawned: () => void tellSupervisor({ brkSpawned: true }),
      readAsset(path) {
        const base = origin?.origin ?? "http://localhost"
        const request = new Request(base + path)
        const { pathname } = new URL(request.url)
        const below = stripBase(pathname, app.baseURL)
        const handlers = matchingHandlers(devHandlers, below)
        return serveFile(request, handlers, selectFile(request, pathname), "127.0.0.1")
      },
      onRender: devErrors.ssr,
      onRead: devReads.add,
      units: { quiet: () => clientLoads.quiet(CLIENT_QUIET_MS) },
    },
  )
  kitState(hamur).devServerConfig = {
    async read() {
      const runtimeConfig = await ssr.runtimeConfig()
      return runtimeConfig
        ? { runtimeConfig: { ...runtimeConfig, public: (runtimeConfig.public ?? {}) as Record<string, unknown> } }
        : undefined
    },
    patchPublic: (path, value) => publicPatches.edit(path, value),
    reset: () => publicPatches.reset(),
  }
  kitState(hamur).devServerRoutes = { read: () => ssr.serverRoutes() }
  kitState(hamur).devServerHooks = { read: () => ssr.hooks() }
  kitState(hamur).devAnalyze = {
    run: () => {
      const { rootDir, dotenv, mode, configFile, set, overrides } = options
      return runDevAnalyze({ rootDir, dotenv, mode, configFile, set, overrides })
    },
  }
  const processes = createDevProcesses(kitState(hamur).devProcesses, {
    line: (name, line) => buildLogger(name).info(line),
    info: (message) => buildLogger("hamur").info(message),
    error: (message) => buildLogger("hamur").error(message),
    push(event) {
      const message = devEventMessage("devtools:process", event)
      if ("text" in message) virtual.broadcast(message.text, "devtools")
    },
  })
  let watcher: Watcher | undefined
  let outsideWatchers: ReturnType<typeof watchFileList> | undefined
  let server: Bun.Server<DevSocketsData> | undefined
  const warming = new AbortController()
  let closing: Promise<void> | undefined
  startup.close = close
  kitState(hamur).devProcessRunner = processes
  const killProcesses = () => processes.killNow()
  process.on("exit", killProcesses)
  added.push(() => process.off("exit", killProcesses))
  let builtAt = Date.now()
  const debuggerLine = options.inspect ? "Debugger: " + inspectorUrl(options.inspect) : undefined
  // Under `--inspect-brk` the first process waits for a debugger before it is ready, so its URL comes before `Local:`.
  if (options.inspect?.brk) log(debuggerLine!)
  // A process held by a debugger ignores the lost IPC channel, so a stop before `Local:` ends the SSR processes itself.
  const stop = () => void closeAndExit(0)
  const removeSignals = () => {
    for (const signal of ["SIGINT", "SIGTERM"] as const) process.off(signal, stop)
  }
  added.push(removeSignals)
  if (options.inspect) {
    for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, stop)
    onSignals?.()
  }

  type SaveBatch = { files: string[]; done: PromiseWithResolvers<void> }
  const pending: SaveBatch[] = []
  let collecting: SaveBatch | undefined

  // A request can arrive before debounce. Later batches must not extend its wait.
  const settled = () => pending.at(-1)?.done.promise

  const configSources = new Set([...imports, ...moduleFiles(hamur.options.modules).map(appPath)])
  const configDir = options.configFile === undefined ? undefined : resolve(options.rootDir)
  const envFiles = new Set(layered.map(({ srcDir }) => join(srcDir, "env.ts")))
  const toolsDirs = hamur.options.experimental.webmcp ? layered.map((dirs) => join(dirs.srcDir, "tools")) : []
  const inTools = (file: string) => toolsDirs.some((dir) => isInside(file, dir))
  const policyDirs = [...layered.map((dirs) => join(dirs.serverDir, "policies")), ...modulePolicyDirs]
  const inPolicies = (file: string) => policyDirs.some((dir) => isInside(file, dir))
  // A moved or deleted folder is reported by its own path, which may hold a policies folder.
  const touchesPolicies = (file: string) => policyDirs.some((dir) => isInside(file, dir) || isInside(dir, file))
  const srcDirs = layered.map((dirs) => dirs.srcDir)
  const feedsServer = (file: string) =>
    ssr.inputs.has(file) ||
    (ssr.startupError() !== undefined && layered.some((dirs) => isInside(file, dirs.serverDir))) ||
    doorRoots(hamur).some(({ door }) => door === file) ||
    (!inTools(file) && isWatched(file, srcDirs))
  const noticed = new Map<string, number>()

  /**
   * A page that none of the saves not handled yet reaches answers from the generation that serves: each save is a file of
   * the server graph that only other pages load, and no door, config, module or env file. A definition a door names is
   * left to the graph: the page that renders it imports it.
   */
  function spared(path: string): boolean {
    const files = pending.flatMap((batch) => batch.files)
    if (
      !files.length ||
      files.some(
        (file) =>
          doorRoots(hamur).some(({ door }) => door === file) ||
          watchedFiles.has(file) ||
          named.counts(file) ||
          configSources.has(file) ||
          envFiles.has(file),
      )
    )
      return false
    const roots = ssr.lazyRoots(files)
    return roots !== undefined && rendersNone(hamur, path, roots)
  }

  // Module sources such as content collections also change when a file appears or disappears.
  // Keep their snapshot separate from the SSR graph: their dev:change hook publishes the update.
  let sources = new Map<string, string>()
  if (named.dirs.length)
    for (const [file, value] of startFiles) if (value !== "dir" && named.counts(file)) sources.set(file, value)
  const scanInputs = batchScans(async () => {
    const next = named.dirs.length ? snapshotFiles([], ignored, extras, sources) : undefined
    const files = [...ssr.inputs].filter((file) => !file.includes("/node_modules/"))
    const times = await Promise.all(
      files.map((file) =>
        stat(file).then(
          (info) => info.mtimeMs,
          () => undefined,
        ),
      ),
    )
    files.forEach((file, index) => {
      const time = times[index]
      if (time === undefined || time <= builtAt || noticed.get(file) === time) return
      noticed.set(file, time)
      watcher?.notify(file)
    })
    if (next) {
      const current = await next
      for (const file of changedBetween(sources, current)) watcher?.notify(file)
      sources = current
    }
  })

  /** macOS FSEvents reports a save tens of ms late, after Bun's dev bundler (its own watcher) may already have pushed the client update. */
  async function catchUp(page?: string): Promise<void> {
    const held = () => page === undefined || !spared(page)
    if (held()) await settled()
    await scanInputs()
    // A save the watcher had not reported yet is one of the unhandled ones now, and may reach this page.
    if (held()) await settled()
  }

  let shellUrl: URL | undefined
  // Bun's dev bundler watches a client file outside the start cwd by inode, missing atomic saves in a layer outside rootDir.
  // The cwd stays there: Bun names client modules from the cwd of each bundle but the entry from the cwd at start.
  const before = process.cwd()
  process.chdir(commonDir([...rootDirs]))
  const runningDir = process.cwd()
  if (embedded && before !== runningDir)
    added.push(() => {
      if (process.cwd() === runningDir) process.chdir(before)
    })
  const tls = embedded
    ? undefined
    : devTls(
        usesDevCertificate(hamur.options.devServer.https, options.https) ? true : hamur.options.devServer.https,
        rootDir,
        devCertDir(buildDir),
      )
  let own: BunFetchRequestInit | undefined = tls ? { tls: { rejectUnauthorized: false } } : undefined
  let origin: URL | undefined
  /** The server's URL, known when `hamur dev` listens or, embedded, at the host's first request. */
  const served = (url: URL) => {
    origin = url
    shellUrl = new URL(SHELL_ROUTE, url)
    if (url.protocol === "https:") own = { tls: { rejectUnauthorized: false } }
  }
  const isReload = (ws: { data: DevSocketData | ReloadSocketData }): boolean => "reload" in ws.data
  const hostname = options.host ?? hamur.options.devServer.host
  const envPort = process.env.PORT ? Number(process.env.PORT) : undefined
  const { devServer } = hamur.options
  const port = options.port ?? envPort ?? devServer.port
  const publicOrigin = startOrigin(app.origin, process.env)
  const originHost = publicOrigin === undefined ? undefined : new URL(publicOrigin).hostname.toLowerCase()
  const hosts: HostOptions = {
    allowedHosts:
      devServer.allowedHosts === true || originHost === undefined
        ? devServer.allowedHosts
        : [...devServer.allowedHosts, originHost],
    host: hostname,
  }
  const devServerHosts: HostOptions = { allowedHosts: devServer.allowedHosts, host: hostname }
  const blockedHosts = new Set<string>()
  const errorPages = new Set<ReloadSocket>()
  const isErrorPage = (ws: { data: DevSocketData | ReloadSocketData }): boolean =>
    isReload(ws) && (ws.data as ReloadSocketData).reload === BUILD_ERROR_STAMP
  const accessPath = (path: string) => (app.caseSensitive ? path : path.toLowerCase())
  const productionRoutes = (next: HamurContext) => {
    const { health, metrics, openapi, revalidate, syncedState, graphql, clientReports, csp } = hamur.options.server
    const endpoints = new Set([
      health && health.path,
      metrics && metrics.prometheus && metrics.prometheus.path,
      openapi && openapi.path,
      openapi && openapi.ui && openapi.ui.path,
      graphql && graphql.path,
      revalidate && (revalidate.path ?? REVALIDATE_PATH),
      syncedState && (syncedState.path ?? SYNCED_PATH),
      clientReports ? clientReports.path : csp && csp.report && "/_hamur/reports",
      cronSchedules(next).length > 0 && CRON_PATH,
    ])
    // Only an explicit path under this prefix counts. An app-wide catch-all grants nothing.
    const named = (route: string) => /^\/_hamur\/[\w.-]+(?:\/|$)/.test(accessPath(route))
    const routes = next.serverRoutes.filter(({ path }) => named(path))
    const router = createServerRouter(routes as unknown as LazyServerRoute[], app.baseURL)
    const middleware = serverRootOrder(doorTable(hamur)).flatMap(({ root }) =>
      root.middleware.filter(({ route }) => route && named(route)),
    )
    const cms = kitState(hamur).serverDoors.some(({ name }) => name === "cms")
    return (pathname: string, path: string, method: string) => {
      if (endpoints.has(path) || router.match(pathname, method)) return true
      if (cms && (path === "/_hamur/cms/domains/check" || path.startsWith("/_hamur/cms/search/"))) return true
      const matches = requestMatcher(pathname, app.baseURL, app.caseSensitive)
      return middleware.some((entry) => matches(entry, method))
    }
  }
  const devData = createDevDataGuard({
    token: devToken,
    secure: tls !== undefined,
    publicOrigin,
    warn: (line) => buildLogger("hamur").warn(line),
  })
  try {
    setEnvValues(await readEnvValues(hamur))
  } catch {
    // The server process reports an invalid app/env.ts value; a guard here then reads its entry as not set.
  }
  const routeHandlers = (next: HamurContext) => ({
    production: productionRoutes(next),
    guardPublic: publicFileGuard(next.routeRules, app.baseURL, app.caseSensitive, hamur.options.server.requestIP),
    ruleHeaders: publicFileHeaders(next.routeRules, app.baseURL, app.caseSensitive),
  })
  let routing = routeHandlers(hamur)
  const unusedWarned = new Set<string>()
  const warnUnusedLayouts = async () => {
    const rules = Object.values(hamur.routeRules).flatMap((value) => (Array.isArray(value) ? value : [value]))
    const named = rules.flatMap((rule) => (typeof rule.appLayout === "string" ? [rule.appLayout] : []))
    for (const line of await unusedLayouts(
      hamur.routes,
      hamur.layouts,
      rootDir,
      named,
      hamur.middleware.map((entry) => entry.path),
    )) {
      if (unusedWarned.has(line)) continue
      unusedWarned.add(line)
      buildLogger("hamur").warn(diagnostic("HAMUR_W1227", line))
    }
  }
  await warnUnusedLayouts()
  let watchOutside: (() => void) | undefined
  function publishRoutes(next: HamurContext) {
    routing = routeHandlers(next)
    // The new routes still need their shell metadata, page reads and GraphQL.
    ssr.scanError = new Error("The new routes are still being scanned")
  }
  const generateTypes = () => typegen(hamur).catch(report)
  let scanOwed: string | undefined
  /** `files` are the saved ones the page stylesheets may depend on; without them, as when a file was added, every list is read again. */
  const rescan = async (reason: string, files?: string[]) => {
    if (scanOwed) files = undefined
    scanOwed = reason
    try {
      await rescanSources(hamur, publishRoutes, report)
      ssr.scanError = undefined
      watchOutside?.()
      await pageStyles.refresh(files)
      await warnUnusedLayouts()
      scanOwed = undefined
      return true
    } catch (error) {
      if (ssr.scanError) ssr.scanError = error instanceof Error ? error : new Error(String(error))
      report(error)
      return false
    }
  }
  const welcomeResponse = (request: Request, answered: Response): Response => {
    const policy = answered.headers.get("content-security-policy")
    const nonce = policy?.match(/'nonce-([A-Za-z0-9+/_=-]+)'/)?.[1] ?? createNonce()
    const headers = new Headers({ "content-type": "text/html; charset=utf-8", "cache-control": "no-store" })
    if (policy?.includes(`'nonce-${nonce}'`)) headers.set("content-security-policy", policy)
    const page = welcomePage({
      nonce,
      pageFile: `${pagesLabel(hamur.options)}/index${hamur.adapter.extensions[0] ?? ""}`,
    })
    return new Response(request.method === "HEAD" ? null : page, { status: 200, headers })
  }
  const websocket: Bun.WebSocketHandler<DevSocketsData> = {
    open: (ws) =>
      isErrorPage(ws)
        ? void errorPages.add(ws as ReloadSocket)
        : isReload(ws)
          ? virtual.open(ws as ReloadSocket)
          : ssr.websocket.open(ws as DevSocket),
    message: (ws, message) =>
      isReload(ws)
        ? isErrorPage(ws)
          ? undefined
          : virtual.message(ws as ReloadSocket, message)
        : ssr.websocket.message(ws as DevSocket, message as string | Uint8Array),
    close: (ws, code, reason) =>
      isErrorPage(ws)
        ? void errorPages.delete(ws as ReloadSocket)
        : isReload(ws)
          ? virtual.close(ws as ReloadSocket)
          : ssr.websocket.close(ws as DevSocket, code, reason),
  }
  let firstRequest = embedded
  let compileServer: Bun.Server<DevSocketsData> | undefined
  const mcpTools = devServer.mcp
    ? devMcpTools({
        hamur,
        logs,
        errors: devErrors,
        reads: devReads,
        compile: async (path, headers) =>
          compileServer && origin
            ? respond(new Request(new URL(path, origin), { headers }), compileServer, false)
            : undefined,
      })
    : undefined
  type FileHandler = (request: Request, peer?: string) => Promise<Response | undefined>

  const publicFile: FileHandler = async (request, peer) => {
    const file = await assets.public(request)
    if (file) return (await routing.guardPublic(request, peer)) ?? routing.ruleHeaders(request, file)
  }

  function selectFile(request: Request, pathname: string): FileHandler | undefined {
    if (request.method !== "GET" && request.method !== "HEAD") return
    if (webWorkers.has(pathname)) return webWorkers.serve
    if (assets.has(pathname))
      return async (request) => {
        const file = await assets.serve(request)
        if (file) return routing.ruleHeaders(request, file)
      }
    const icon = serveIcon(hamur, request)
    if (icon) return async () => icon
  }

  const missingFile = async () => new Response("Not found", { status: 404 })
  const crossSite = (request: Request) => isCrossSite(request, devServerHosts, publicOrigin)

  async function serveFile(
    request: Request,
    handlers: DevHandlerEntry[],
    file: FileHandler | undefined,
    peer?: string,
  ) {
    const answer = await serveDevHandler(handlers, request, app.baseURL, crossSite)
    if (answer) return answer
    // A registered web worker has priority over the service worker and the remaining files.
    if (file !== webWorkers.serve) {
      const worker = await serviceWorker.serve(request)
      if (worker) return worker
    }
    if (!file) return publicFile(request, peer)
    return (await file(request, peer)) ?? missingFile()
  }

  function browserAsset(route: string, path: string): boolean {
    const prefix = route.replace(/\/+$/, "")
    const name = path.slice(prefix.length)
    return (
      (prefix === "/_hamur/content/dev" && /^\/(chunks|search)\/[^/]+\.json$/.test(name)) ||
      (prefix === "/_hamur/qwik" && /^\/\w+\.js$/.test(name)) ||
      (prefix === "/_hamur/cms/extensions/dev.js" && !name)
    )
  }

  async function ownsPath(pathname: string, path: string): Promise<boolean> {
    try {
      if (createServerRouter(hamur.serverRoutes as unknown as LazyServerRoute[], app.baseURL).at(pathname)) return true
      return (await matchDevRoute(hamur, path)) !== undefined
    } catch {
      return true
    }
  }

  async function respond(
    incoming: Request,
    server: Bun.Server<DevSocketsData>,
    mounted = embedded,
  ): Promise<Response | null | undefined> {
    const { pathname, searchParams } = new URL(incoming.url)
    const path = stripBase(pathname, app.baseURL)
    // A decoded alias can reserve a path. Only the original URL can select a public endpoint.
    let decoded = tryDecodeSegment(path ?? pathname)
    if (path === undefined && decoded) decoded = stripBase(decoded, app.baseURL) ?? decoded
    if (decoded) decoded = accessPath(decoded)
    const reserved = /^\/+_hamur\//.test(decoded ?? "") || accessPath(pathname).startsWith("/_hamur/")
    if (mounted && path === undefined && !reserved) return null
    if (mounted && stale)
      return new Response(STALE_MESSAGE, { status: 503, headers: { "content-type": "text/plain; charset=utf-8" } })
    const owned =
      !mounted || reserved || decoded === undefined || (path !== undefined && (await ownsPath(pathname, path)))
    compileServer = server
    if (firstRequest) {
      firstRequest = false
      served(server.url)
      void hamur.hooks
        .callHook("dev:ready", { url: server.url.href })
        .catch(report)
        .then(() => processes.start())
    }
    const blocked = blockedHost(incoming, hosts)
    if (blocked !== undefined) {
      if (!owned) return null
      if (!blockedHosts.has(blocked)) buildLogger("hamur").warn(link(HAMUR_W1228, { host: JSON.stringify(blocked) }))
      blockedHosts.add(blocked)
      return blockedHostResponse(blocked)
    }
    const peer = server.requestIP(incoming)?.address
    const read = incoming.method === "GET" || incoming.method === "HEAD"
    const checked = await devData.check(incoming, peer, server.port!, selectDev)
    if (checked instanceof Response) return checked
    // A middleware host may still need the body after a miss.
    const readable = owned || incoming.body === null ? incoming : incoming.clone()
    return checked(withoutDevCookie(readable))

    async function selectDev(request: Request): Promise<DevSelection> {
      const data = (handle: DevSelection["handle"]): DevSelection => ({ kind: "data", handle })
      if (isTaskPath(path ?? ""))
        return data(async (request) => {
          server.timeout(incoming, 0)
          await catchUp()
          return ssr.fetch(request, "", undefined, peer)
        })
      if (pathname === RELOAD_ENDPOINT) {
        const devtools = searchParams.get("devtools") === "1"
        return {
          kind: devtools ? "data" : "reload",
          handle: (request) => {
            if (!devtools && crossSite(request)) return crossSiteResponse(pathname)
            return server.upgrade(incoming, {
              data: {
                hamur: true,
                reload: searchParams.get("stamp"),
                bare: searchParams.get("bare") === "1",
                islands: searchParams.get("islands") === "1",
                devtools,
              },
            })
              ? undefined
              : new Response("WebSocket upgrade failed", { status: 400 })
          },
        }
      }
      if (request.method === "GET" && pathname === LOGS_ENDPOINT)
        return data(() => {
          server.timeout(incoming, 0)
          return logsResponse(logs, incoming)
        })
      if (request.method === "POST" && pathname === OVERLAY_ENDPOINT)
        return data((request) =>
          overlayResponse(
            request,
            server.url,
            own,
            appPath,
            buildWarnings,
            `${publicPath(hamur)}worker/`,
            (info, page) => devErrors.client(info, page),
          ),
        )
      if (read && path === ROUTES_PATH) return data((request) => routesResponse(devRouteTable(hamur), request))
      if (read && path === INSPECT_PATH)
        return data((request) => inspectResponse(inspectStoreOf(hamur), request, rootDir))
      if (mcpTools && path === DEV_MCP_PATH) return data((request) => devMcpResponse(request, mcpTools, report))
      if (path === OPEN_IN_EDITOR_PATH)
        return data((request) => openInEditorResponse(request, { rootDir, roots: [...rootDirs] }))

      const handlers = matchingHandlers(devHandlers, path)
      const checksSources = named.dirs.length > 0 && handlers.length > 0
      if (checksSources) await catchUp()
      const file = selectFile(request, pathname)
      function select(kind: DevSelection["kind"], selected = file): DevSelection {
        return {
          kind,
          async handle(request) {
            const answer = await serveFile(request, handlers, selected, peer)
            return answer ?? serveApp(request, checksSources)
          },
        }
      }

      if (decoded === undefined) return select("data")
      if (!reserved) return select(file ? "asset" : "app")
      if (!path) return select("data")
      const raw = accessPath(path)
      if (
        !raw.startsWith("/_hamur/") ||
        /^\/_hamur\/(devtools|dev)(\/|$)/.test(decoded) ||
        [ROUTES_PATH, INSPECT_PATH, OPEN_IN_EDITOR_PATH, LOGS_ENDPOINT, OVERLAY_ENDPOINT].includes(decoded) ||
        (request.method === "POST" && decoded.endsWith("/_hamur/polar/fake/control")) ||
        isTaskPath(decoded)
      )
        return select("data")

      const encodedSlash = /%2f/i.test(path)
      if (read && !encodedSlash && handlers.some(({ route }) => browserAsset(route, path)))
        return select("asset", missingFile)
      for (const { route } of devHandlers) {
        const prefix = accessPath(route)
        if (!prefix.startsWith("/_hamur/")) continue
        if (matchesRoute(prefix, decoded) || (raw !== decoded && matchesRoute(prefix, raw))) return select("data")
      }
      if (!encodedSlash) {
        const kind = /^\/_hamur\/([^/]+)\/[^/]+$/.exec(path)?.[1]
        if (kind === "fn" || kind === "islands" || kind === "components") return select(kind)
      }
      if (file) return select("asset")
      if (read && extname(path) && hasPublicFile(hamur, path)) return select("asset", publicFile)
      return select(routing.production(pathname, path, request.method) ? "app" : "data")
    }

    async function serveApp(request: Request, checksSources: boolean) {
      // Bun's HMR can reload the page before the server rebuild for the same edit is done; answer from the new worker.
      // The wait can outlast Bun's idle timeout, which would close the connection instead of answering.
      server.timeout(incoming, 0)
      const page = read ? path : undefined
      if (!checksSources) await catchUp(page)
      if (!owned && (doorFailure || ssr.startupError())) return null
      if (doorFailure && request.headers.get("accept")?.includes("text/html"))
        return withOverlay(
          new Response("<!doctype html><html><body></body></html>", {
            status: 500,
            headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
          }),
          doorFailure,
          undefined,
          [],
          [...buildWarnings],
          openInEditorEndpoint(app.baseURL),
        )
      const shellAnswer = shellUrl ? await fetch(shellUrl, own) : undefined
      // Bun's build-error script throws inside SSR HTML; on its own page it shows the overlay.
      if (shellAnswer && !shellAnswer.ok && read && request.headers.get("accept")?.includes("text/html")) {
        if (!owned) {
          await shellAnswer.body?.cancel()
          return null
        }
        const page = (await shellAnswer.text()).replace(/<\/body>|$/, (end) => ERROR_PAGE_RELOAD + end)
        return new Response(page, {
          status: shellAnswer.status,
          headers: {
            "content-type": shellAnswer.headers.get("content-type") ?? "text/html",
            "cache-control": "no-store",
          },
        })
      }
      const startup = ssr.startupError()
      if (startup && request.headers.get("accept")?.includes("text/html"))
        return withOverlay(
          new Response("<!doctype html><html><body></body></html>", {
            status: 500,
            headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
          }),
          startup,
          undefined,
          [],
          [...buildWarnings],
          openInEditorEndpoint(app.baseURL),
        )
      const html: string = shellAnswer ? await shellAnswer.text() : ""
      const answer = await ssr.fetch(
        request,
        OVERLAY_HOOK_SCRIPT + (html.match(CLIENT_TAGS)?.join("") ?? ""),
        (data, headers) => server.upgrade(incoming, { data: { ...data, hamur: true }, headers: new Headers(headers) }),
        peer,
      )
      if (answer?.status === 404 && read && path === "/" && hasNoPages(hamur)) return welcomeResponse(request, answer)
      if (!owned && answer?.status === 404) {
        await answer.body?.cancel()
        return null
      }
      return answer
    }
  }
  const forwardConsole = createConsoleForwarder({
    mode: devServer.console,
    root: rootDir,
    load: async (url) => (origin ? bundleLoader(origin, own, `${publicPath(hamur)}worker/`)(url) : undefined),
    appPath,
    write: writeLog,
  })
  /** Requests that come before the first server build is done wait here; `undefined` once it is. */
  let starting: PromiseWithResolvers<void> | undefined = Promise.withResolvers<void>()
  const answerRequests = () => {
    starting?.resolve()
    starting = undefined
  }
  let warmPages: (() => void) | undefined
  if (!embedded) {
    const serve = (port: number) =>
      Bun.serve<DevSocketsData>({
        ...(tls ? { tls } : {}),
        port,
        hostname,
        reusePort: false,
        development: {
          allowedHosts: hosts.allowedHosts,
          hmr: devServer.hmr,
          console: false,
          chromeDevToolsAutomaticWorkspaceFolders: devServer.chromeWorkspace,
        },
        routes: { [SHELL_ROUTE]: shell },
        websocket,
        async fetch(incoming, server) {
          try {
            if (starting) {
              server.timeout(incoming, 0)
              await starting.promise
            }
            return (await respond(incoming, server)) ?? undefined
          } catch (error) {
            return serveError(error, incoming, buildLogger())
          }
        },
        error: (error) => serveError(error, undefined, buildLogger()),
      })
    try {
      server = serveOnPort(serve, {
        port,
        explicit: options.port !== undefined || envPort !== undefined || wasSet(hamur.options, "devServer.port"),
        hostname,
        log,
      })
    } catch (error) {
      if (!(error instanceof ListenError)) throw error
      buildLogger().error(`error: ${error.message}`)
      await tellSupervisor({ failed: startFailure(error) })
      return closeAndExit(1)
    }
    served(server.url)
    const warmup: WarmupOptions = {
      origin: server.url,
      shell: SHELL_ROUTE,
      baseURL: app.baseURL,
      paths: devServer.warmup,
      signal: warming.signal,
      debug: (line) => buildLogger("hamur").debug(line),
      init: own,
    }
    const client = warmClient(warmup)
    warmPages = () => void client.then(() => warmPaths(warmup)).catch(report)
  }

  const started = performance.now()
  await ssr
    .rebuild()
    .then((ready) => ready && log(`Server built in ${Math.round(performance.now() - started)} ms`), report)
  const savedSinceStart = async () =>
    new Set([
      ...changedBetween(startFiles, await snapshotFiles(startPaths, ignored, extras)),
      ...(await changedSince(restartFiles)),
    ])
  // A save made during the build is not in it: requests then wait until the watcher has it, and with it for the next build.
  if (!(await savedSinceStart()).size) answerRequests()

  const watchedFiles = new Set([
    ...devHandlerFiles(hamur),
    ...kitState(hamur).watchFiles,
    ...(options.configFile === undefined ? [] : [resolve(options.rootDir, options.configFile)]),
  ])
  const hmr = hamur.options.devServer.hmr
  const serverOnly = serverOnlyFile(hamur)
  const forClient = (file: string) => !serverOnly(file) && (!named.counts(file) || clientLoads.has(file))

  /** One teardown for a restart, SIGINT, SIGTERM and a lost supervisor: a second call waits for the first. */
  function close(): Promise<void> {
    closing ??= (async () => {
      warming.abort()
      watcher?.close()
      // Closing the watcher cancels the debounce timer, so the last batch will never be dispatched.
      if (watcher && collecting) {
        pending.pop()
        collecting.done.resolve()
        collecting = undefined
      }
      outsideWatchers?.close()
      try {
        await hamur.hooks.callHook("close")
      } catch (error) {
        buildLogger("hamur").error(`close hook failed: ${error instanceof Error ? error.message : String(error)}`)
      } finally {
        try {
          await processes.close()
        } finally {
          // The returned promise stays pending while a handler awaits its own `fetch(shellUrl)`, and nothing else holds the event loop, so awaiting it exits 0.
          void server?.stop(true)
          try {
            await ssr.close()
          } finally {
            release()
          }
        }
      }
    })()
    return closing
  }

  async function closeAndExit(code: number): Promise<never> {
    try {
      await close()
    } catch (error) {
      report(error)
    } finally {
      process.exit(code)
    }
  }

  /** Embedded, the host's process cannot be restarted from here: `fetch` answers 503 until the host restarts. */
  async function restart(): Promise<void> {
    if (!embedded) return closeAndExit(RESTART_EXIT_CODE)
    if (!stale) log(STALE_MESSAGE)
    stale = true
  }

  kitState(hamur).restart = async () => {
    log("restart requested by a module")
    await restart()
  }

  let startupShown = false
  async function showStartupError(): Promise<void> {
    const error = ssr.startupError()
    if (!error) return
    startupShown = true
    const info = await serverOverlayInfo(error)
    virtual.broadcast(JSON.stringify({ type: "overlay", error: { ...info, build: [...buildWarnings] } }))
  }

  async function updatePolicies(): Promise<boolean> {
    try {
      hamur.authz = await compileAuthz(hamur.options, kitState(hamur).policies)
      virtual.policyError = undefined
      return true
    } catch (error) {
      report(error)
      await showPolicyError(error)
      return false
    }
  }

  /** A policy error is shown over the page while the server keeps the last good policy set. */
  async function showPolicyError(error: unknown): Promise<void> {
    const info = await serverOverlayInfo(error)
    if (error instanceof PolicyError && error.file !== undefined && error.line !== undefined) {
      const { file, line, column } = error
      const source = await Bun.file(file)
        .text()
        .catch(() => undefined)
      if (source !== undefined) Object.assign(info, { file, line, column, frame: codeFrame(source, line, column) })
    }
    virtual.policyError = JSON.stringify({ type: "overlay", error: { ...info, build: [...buildWarnings] } })
    virtual.sendPolicyError()
  }

  /** With the saved `files`, the generation builds only what they reach when it can; see `SsrWorkers.rebuild`. */
  async function rebuildServer(reason: string, files?: string[]): Promise<boolean> {
    const time = performance.now()
    builtAt = Date.now()
    virtual.status("building")
    try {
      const failed = doorFailure || ssr.startupError()
      if (files && failed) buildLogger("hamur").debug(`${WHOLE_BUILD}: the last server build or start failed`)
      if (!(await ssr.rebuild(failed ? undefined : files))) {
        virtual.status("failed")
        return false
      }
      doorFailure = undefined
      rebuildFailure = undefined
      virtual.status("ok")
      if (startupShown) {
        startupShown = false
        await virtual.reload()
      }
      log(`${reason}: server rebuilt in ${Math.round(performance.now() - time)} ms`)
      return true
    } catch (error) {
      if (error instanceof DoorImportError) doorFailure = error
      rebuildFailure = error instanceof Error ? error : new Error(String(error))
      virtual.status("failed")
      if (error !== ssr.scanError) report(error)
      await showStartupError()
      return false
    }
  }

  /**
   * macOS FSEvents can report the writes that created the app before the runner started, seconds late. A file with a stamp counts by
   * its text, since a config may write one with the same text each time it is evaluated.
   */
  const changedSinceStart = async (file: string): Promise<boolean> => {
    const stamp = restartFiles[file]
    if (stamp !== undefined) return (await changedSince({ [file]: stamp })).length > 0
    return stat(file).then(
      (info) => info.mtimeMs > startedAt,
      () => true,
    )
  }

  const dotenv = dotenvFiles(rootDir, options.dotenv, options.mode)

  const taken = createSeen()

  async function rewrite(file: string): Promise<void> {
    if (await rewriteInPlace(file)) await taken.take(file)
  }

  async function reloadBrowser(): Promise<void> {
    await virtual.reload()
    log("Reloading the browser")
  }

  async function rescanReason(files: string[], structural: string[], images: number): Promise<string | undefined> {
    if (structural.length) return "Files added or removed"
    if (files.includes(routeTable)) return `${slashPath(relative(rootDir, routeTable))} changed`
    if (files.some((file) => documentDirs.some((dir) => isInside(file, dir)))) return "Document changed"
    if (images) return "Icon or image files changed"
    if (
      (await metaLiteralsChanged(hamur.routes, files)) ||
      (await shellMetaChanged(hamur, files)) ||
      (await pageReadsChanged(hamur, files)) ||
      (await standaloneHydrateChanged(hamur, files))
    )
      return "Page meta or reads changed"
  }

  async function handle(saved: string[]): Promise<void> {
    forwardConsole.reset()
    const fresh = await Promise.all(saved.map((file) => taken.isNew(file)))
    const written = saved.filter((_, index) => fresh[index])
    if (!written.length) return
    const reloadsBefore = virtual.reloadCount()
    const changes = await callChangeHooks(written)
    const whole = changes.some((change) => change.rebuildServer) || templateWritten()
    const handled = await decide(written, await listedDependents(changes), whole)
    if (whole && !handled) await rebuildServer("dev:change")
    if (kitState(hamur).failedTemplates?.size) scanOwed ??= "A template failed"
    if (
      changes.some((change) => change.reload) ||
      (!hmr && virtual.reloadCount() === reloadsBefore && written.some(forClient))
    ) {
      await reloadBrowser()
    }
  }

  const known = new Set<string>()

  async function changeType(file: string): Promise<DevChange["type"] | undefined> {
    const info = await stat(file).catch(() => undefined)
    if (info?.isDirectory()) return undefined
    if (!info) {
      known.delete(file)
      return "unlink"
    }
    const added = !known.has(file) && info.birthtimeMs > startedAt
    known.add(file)
    return added ? "add" : "change"
  }

  async function callChangeHooks(files: string[]): Promise<DevChange[]> {
    const changes: DevChange[] = []
    for (const file of files) {
      const type = await changeType(file)
      if (!type) continue
      const shown = relative(rootDir, file).split(sep).join("/")
      const change: DevChange = { type, file, relative: shown, reload: false, rebuildServer: false, dependents: [] }
      changes.push(change)
      try {
        await hamur.hooks.callHook("dev:change", change)
      } catch (error) {
        buildLogger("hamur").error(
          `dev:change hook failed for ${shown}: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
    }
    return changes
  }

  /** The batch's `dependents`, each once in the order listed; a relative entry is logged, a missing file dropped. */
  async function listedDependents(changes: DevChange[]): Promise<string[]> {
    const listed: string[] = []
    for (const change of changes)
      for (const [index, path] of (Array.isArray(change.dependents) ? change.dependents : []).entries()) {
        if (typeof path !== "string" || !isAbsolute(path)) {
          buildLogger("hamur").error(
            `dev:change hook for ${change.relative}: dependents[${index}] must be an absolute path (got ${JSON.stringify(path)})`,
          )
          continue
        }
        if (!listed.includes(path)) listed.push(path)
      }
    const found = await Promise.all(
      listed.map((file) =>
        stat(file).then(
          (info) => info.isFile(),
          () => false,
        ),
      ),
    )
    return listed.filter((_, index) => found[index])
  }

  /** A hook's `updateTemplates` rewrites `.hamur/` files the server build read; they are newer than that build. */
  function templateWritten(): boolean {
    return hamur.templates.some((template) => {
      if (!("write" in template && template.write)) return false
      const file = join(buildDir, template.filename)
      return ssr.inputs.has(file) && (statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0) > builtAt
    })
  }

  /** `whole`: a hook asked for a server rebuild or rewrote a template, which only a whole build reads again. Returns true on a restart or a build attempt. */
  async function decide(written: string[], dependents: string[] = [], whole = false): Promise<boolean> {
    for (const file of dependents) dropCachedTransforms(hamur, file)
    const pageScriptEdit = pageScriptChanged(hamur, written)
    const importers = [...new Set([...dependents, ...queryDependents(hamur, written)])].filter(
      (file) => !written.includes(file),
    )
    await Promise.all(importers.map((file) => rewrite(file).catch(report)))
    const files = [...written, ...importers]
    const candidates = files.filter(
      (file) =>
        isRestartFile(file, rootDir, rootDirs, configDir) ||
        configSources.has(file) ||
        watchedFiles.has(file) ||
        dotenv.has(file) ||
        envFiles.has(file),
    )
    const changed = await Promise.all(candidates.map(changedSinceStart))
    const restartFile = candidates.find((_, index) => changed[index])
    if (restartFile) {
      const shown = watchedFiles.has(restartFile)
        ? shownPath(rootDir, restartFile)
        : slashPath(relative(rootDir, restartFile))
      log(embedded ? `${shown} changed` : `${shown} changed${watchedFiles.has(restartFile) ? ";" : ","} restarting`)
      await restart()
      return true
    }

    let attempted = false
    const redirects = redirectsFile(hamur.options)
    if (redirects !== undefined && files.includes(redirects)) {
      if (await loadRedirects(hamur.options).catch(report)) {
        await rebuildServer(`${shownPath(rootDir, redirects)} changed`)
        attempted = true
      }
      if (!scanOwed && files.every((file) => file === redirects)) return attempted
    }

    if (files.some(inTools)) {
      const tools = await scanTools(hamur, hamur.routes).catch(report)
      if (tools) {
        Object.assign(hamur, tools)
        await virtual.refreshTools()
      }
      if (!scanOwed && files.every(inTools)) return attempted
    }

    const events = files.filter((file) => moduleEventFiles.has(file))
    if (events.length) {
      const reason = `${events.map((file) => shownPath(rootDir, file)).join(", ")} changed`
      if (await rescan(reason, files)) {
        await generateTypes()
        await rewriteStubs()
        await rebuildServer(reason)
        attempted = true
      }
      if (events.length === files.length) return attempted
    }

    const policies = files.filter(touchesPolicies)
    if (policies.length) {
      const reason = `${policies.map((file) => slashPath(relative(rootDir, file))).join(", ")} changed`
      if (await updatePolicies()) {
        if (!events.length) await rescan(reason, files)
        if (!scanOwed) await generateTypes()
        if (await rebuildServer(reason)) await virtual.reload()
        attempted = true
      }
      if (files.every((file) => inPolicies(file) || moduleEventFiles.has(file))) return attempted
    }

    const workerEdit = [webWorkers, serviceWorker].map((workers) => workers.changed(files)).includes(true)
    const globs = await refreshGlobs(hamur, files)
    const structural = (await structure.update(files)).filter((path) => !unscanned(path))
    const appPages = pagesDirs(hamur.options, srcDir)
    const images = files.filter(
      (file) =>
        (dirname(file) === srcDir && (isIconName(basename(file)) || isMetadataImageName(basename(file)))) ||
        (appPages.some((dir) => isInside(file, dir)) && isMetadataImageName(basename(file))),
    ).length
    // with other files in the batch, the images are part of the full rescan below
    if (!scanOwed && images && images === files.length) {
      await virtual.write()
      await rebuildServer("Icon or image files changed")
      await virtual.reload()
      return true
    }

    const publicOnly =
      !images && structural.length && structural.every((path) => publicFolders.some((dir) => isInside(path, dir)))
    if (publicOnly) await virtual.write()
    const reason = scanOwed ?? (publicOnly ? undefined : await rescanReason(files, structural, images))
    if (reason && images) await virtual.write()
    // Don't repeat a failed scan in this batch. The remaining edits can still build.
    if (reason && !(scanOwed && (events.length || policies.length)))
      await rescan(reason, structural.length ? undefined : [...files, ...globs])
    if (reason && !scanOwed) {
      await generateTypes()
      await rewriteStubs()
      await rebuildServer(reason)
      await reloadBrowser()
      return true
    }

    const proseEdit = await virtual.refreshProse(files).catch((error) => {
      report(error)
      return false
    })

    // A page's text gives its route types file `Errors` and, for the pages below it, the layout.
    const pages = pageFiles(hamur.routes)
    if (files.some((file) => pages.has(file))) await writePageTypes(hamur).catch(report)
    await refreshServerOnlyPages(hamur, files)
    const restyled = await pageStyles.refresh([...files, ...globs])

    let namesChanged = false
    const doorEdit = files.some(isDoorSource)
    if (doorEdit && !scanOwed) {
      const reads = resolvedReads(hamur)
      if (await rescan("A door changed", [])) {
        await generateTypes()
        const names = doorNames()
        namesChanged = names !== knownDoors || resolvedReads(hamur) !== reads
        knownDoors = names
        await rewriteStubs()
      }
    }
    const graphqlFile = (file: string, dir: "serverDir" | "srcDir") =>
      file.endsWith(".graphql") && layered.some((dirs) => isInside(file, join(dirs[dir], "graphql")))
    const graphqlIn = (dir: "serverDir" | "srcDir") => files.some((file) => graphqlFile(file, dir))
    const server = [
      ...files.filter((file) => feedsServer(file) || (!!hamur.graphql && graphqlFile(file, "serverDir"))),
      ...globs.filter((file) => !files.includes(file)),
    ]
    const operations = !!hamur.graphql && graphqlIn("srcDir")
    const schema = graphqlIn("serverDir")
    if (hamur.graphql && (operations || schema)) {
      await refreshGraphQL(hamur)
      for (const error of [...(hamur.graphql?.errors ?? []), ...(hamur.graphql?.operationErrors ?? [])])
        buildLogger("hamur").error(String(error))
      await generateTypes()
    }
    if (!server.length) {
      if (workerEdit || pageScriptEdit || proseEdit) {
        await reloadBrowser()
      }
      return attempted
    }
    // What a door or a glob reaches, a GraphQL schema and a worker are read when the whole graph is built.
    function wholeBuildReason(): string | undefined {
      if (whole) return "a dev:change hook asked for it or rewrote a template"
      if (doorEdit) return "a door changed"
      if (operations || schema) return "a GraphQL file changed"
      if (workerEdit) return "a worker changed"
      if (globs.length) return "a glob import reaches the file"
    }
    const wholeReason = wholeBuildReason()
    if (wholeReason) buildLogger("hamur").debug(`${WHOLE_BUILD}: ${wholeReason}`)
    const edited = server.map((file) => slashPath(relative(rootDir, file))).join(", ")
    if (!(await rebuildServer(edited, wholeReason ? undefined : server))) return true
    if (server.some((file) => changesData(file))) await virtual.refreshData()
    const dataEdit = server.some((file) => DATA_FILE.test(file) && !changesData(file))
    if (
      workerEdit ||
      pageScriptEdit ||
      proseEdit ||
      dataEdit ||
      !hamur.options.app.scripts ||
      operations ||
      namesChanged ||
      restyled ||
      // Component HMR does not run route middleware again for the open page.
      server.some(
        (file) =>
          middlewareDirs.some((dir) => isInside(file, dir)) ||
          hamur.middleware.some((entry) => entry.path === file) ||
          middlewareFiles(hamur).includes(file),
      ) ||
      files.some((file) => reloadConfigFiles.has(file) || serverPageFiles(hamur).has(file))
    ) {
      await reloadBrowser()
    } else {
      const { folderOf } = fileLibraries(hamur)
      virtual.reloadBare(files.every((file) => (folderOf(file) ?? islandOfFile(hamur, file)) !== undefined))
    }
    return true
  }

  let knownDoors = doorNames()
  let knownChains = await chainSignatures(hamur)

  /** Has the client load each definition file again whose stub holds other middleware or another page's `entries` than before. */
  async function rewriteStubs(): Promise<void> {
    const chains = await chainSignatures(hamur).catch(() => knownChains)
    await Promise.all(
      [...chains]
        .filter(([file, signature]) => knownChains.get(file) !== undefined && knownChains.get(file) !== signature)
        .map(([file]) => rewrite(file).catch(report)),
    )
    knownChains = chains
  }

  /** A door or a definition decides routes, names and lists, which the build reads as text. */
  function isDoorSource(file: string): boolean {
    const table = doorTable(hamur)
    return table.roots.some(({ door }) => door === file) || table.files.has(file)
  }

  /** What the `#server` stub of each door exports, and the middleware its stubs carry. */
  function doorNames(): string {
    const table = doorTable(hamur)
    return JSON.stringify([
      [...table.doors].map(([door, entries]) => [door, entries.map(({ name }) => name)]),
      [...table.chains],
    ])
  }

  /** `.server.*` files and `server/` feed page data but not the client bundle, so HMR cannot show their edits. */
  function changesData(file: string): boolean {
    return layered.some((dirs) => isInside(file, dirs.serverDir)) || SERVER_ONLY.test(file)
  }

  async function reloadErrorPages(): Promise<void> {
    if (!errorPages.size || !shellUrl) return
    const answer = await fetch(shellUrl, own)
    await answer.body?.cancel()
    if (answer.ok) for (const socket of errorPages) socket.send(JSON.stringify({ type: "reload" }))
  }

  async function globDirsOutside(): Promise<string[]> {
    const dirs = [...globState(hamur).records.values()]
      .flatMap((record) => globDirs(hamur, record))
      .filter((dir) => ![...rootDirs].some((root) => isInside(dir, root)))
    const exist = await Promise.all(
      dirs.map((dir) =>
        stat(dir).then(
          (info) => info.isDirectory(),
          () => false,
        ),
      ),
    )
    return [...new Set(dirs.filter((_, index) => exist[index]))]
  }

  const poll = devServer.watch.poll
  const wslNotice = wslPollNotice(rootDir, poll)
  if (wslNotice !== undefined) log(wslNotice)

  /** Bun's dev bundler has its own fs.watch, which a poll does not reach: a touch gives it the event, and a refused touch reloads the page. */
  async function passOn(files: string[]): Promise<void> {
    if (poll === false || !watcher) return
    const touched = await Promise.all(files.filter(forClient).map((file) => watcher!.touch(file)))
    expectLoads(files)
    if (touched.includes(false)) {
      await reloadBrowser()
    }
  }

  warnMissing(named, rootDir, (dir) => isWatched(dir, rootDirs))

  let queue = Promise.resolve()
  watcher = watchFiles(
    [...rootDirs, ...(await existingDirs(publicFolders)), ...(await globDirsOutside()), ...modulePolicyDirs],
    (files) => {
      sourceCss
        .changed(files)
        .then((written) => expectLoads(written))
        .catch(report)
      // Until the store fills, each save starts a whole build. Keep the polling delay so bursts of edits can reach the browser first.
      const loads = poll === false ? expectLoads(files, ssr.unitsReady()) : undefined
      // A server rebuild runs its plugins on this thread, where Bun's dev bundler runs its own: an open page's update goes first, for up to CLIENT_FIRST_MS.
      const client = loads && virtual.clientPages() > 0 ? Promise.race([loads, Bun.sleep(CLIENT_FIRST_MS)]) : undefined
      const batch = collecting
      collecting = undefined
      queue = queue
        .then(() => client)
        .then(() => handle(files))
        .catch(report)
        .then(() => passOn(files))
        .catch(report)
        .then(reloadErrorPages)
        .catch(report)
        .finally(() => {
          if (!batch) return
          pending.shift()
          batch.done.resolve()
        })
    },
    (file) => {
      guard.changed(file)
      importCaseChanged(hamur, file)
      if (!feedsServer(file) && !named.counts(file)) return
      if (!collecting) {
        collecting = { files: [], done: Promise.withResolvers<void>() }
        pending.push(collecting)
      }
      collecting.files.push(file)
    },
    ignored,
    poll === false ? undefined : poll,
    extras,
  )

  const envFile = options.dotenv === undefined ? [] : [resolve(rootDir, options.dotenv)]
  const outside = [...watchedFiles, ...moduleEventFiles, ...envFile].filter((file) => !isWatched(file, rootDirs))
  const outsideChanged = (file: string) => {
    const batch = { files: [file], done: Promise.withResolvers<void>() }
    // This save runs before any batch still waiting for debounce. Keep pending in queue order.
    pending.splice(collecting ? pending.length - 1 : pending.length, 0, batch)
    queue = queue
      .then(() => handle(batch.files))
      .catch(report)
      .finally(() => {
        pending.shift()
        batch.done.resolve()
      })
  }
  outsideWatchers = watchFileList(outsideChanged, poll === false ? undefined : poll)
  // A rescan may follow a page's middleware into another package.
  watchOutside = () => {
    const followed = middlewareFiles(hamur).filter((file) => !isWatched(file, rootDirs))
    outsideWatchers?.update([...outside, ...followed])
  }
  watchOutside()

  // macOS fs.watch returns before FSEvents delivers; a save right after `Local:` must not be missed.
  if (!(await watcher.armed(WATCH_ARM_MS)) && options.debug)
    log(`The file watcher reported no probe within ${WATCH_ARM_MS / 1000} s; a save made now may be missed`)
  for (const file of await savedSinceStart()) {
    if (outside.includes(file)) outsideChanged(file)
    else watcher.notify(file)
  }
  answerRequests()
  const parts: DevParts = { hamur, shell, fetch: respond, websocket, close }
  if (embedded || !server) {
    if (kitState(hamur).restartRequested && !stale) await kitState(hamur).restart!()
    return parts
  }
  const url = isWildcardHost(hostname) ? `${server.url.protocol}//localhost:${server.port}/` : server.url.href
  const networks = isWildcardHost(hostname) ? networkUrls(server.url.protocol, server.port!) : []
  const printUrls = (first = false) => {
    log(`Local: ${url}`)
    if (first && reader === "agent" && devServer.mcp !== false)
      log(`Dev MCP: ${new URL(app.baseURL.replace(/\/$/, "") + DEV_MCP_PATH, url).href}`)
    for (const network of networks) log(`Network: ${network}`)
    if (publicOrigin !== undefined) log(`Public: ${publicOrigin}`)
  }
  // Before `Local:`: whoever reads it may stop the server at once, and a signal with no handler ends it without its close.
  removeSignals()
  process.on("SIGINT", stop)
  process.on("SIGTERM", stop)
  onSignals?.()
  printUrls(true)
  if (options.qr && networks[0] !== undefined) for (const line of qrLines(networks[0])) log(line)
  if (debuggerLine !== undefined && !options.inspect?.brk) log(debuggerLine)
  warmPages?.()
  const shortcuts = shortcutsEnabled(process.env, { reader })
  if (shortcuts) log("press h + enter to show help")
  // Written past the logger: a logged line would sit in the ring that /_hamur/logs replays.
  if (!isLoopbackBind(hostname))
    process.stderr.write(
      `[hamur] On another device, open a URL once with ?${DEV_TOKEN_PARAM}=${devToken} to use the devtools\n`,
    )
  void startUpdateCheck(
    devServer.updateCheck,
    {
      fetch: (target, init) => fetch(target, init),
      now: Date.now,
      env: process.env,
      cacheDir: hamur.options.cacheDir,
      current: pkg.version,
      onFailure: options.debug ? (message) => log(`The update check failed: ${message}`) : undefined,
    },
    log,
  )
  if (kitState(hamur).restartRequested) await kitState(hamur).restart!()
  await hamur.hooks.callHook("dev:ready", { url })
  processes.start()

  if (shortcuts) {
    readShortcuts(process.stdin, {
      log,
      restart: () => void closeAndExit(RESTART_EXIT_CODE),
      urls: printUrls,
      open: () => openUrl(openTarget(url, app.baseURL, options.open ?? devServer.open)),
      clear: () => void process.stdout.write(CLEAR_TERMINAL),
      quit: stop,
    })
  }
  await tellSupervisor({ ready: url })
  return parts
}
