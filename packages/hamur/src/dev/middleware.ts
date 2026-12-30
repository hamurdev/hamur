import { DiagnosticError, diagnostic } from "../shared/diagnostics/index.ts"
import { rm } from "node:fs/promises"
import { join, relative, resolve, sep } from "node:path"
import { loadedFromDotenv } from "../config/dotenv.ts"
import type { DevMiddleware, DevMiddlewareOptions } from "../kit/programmatic.ts"
import { createAppKey, DEV_KEY_ENV } from "../server/crypto/app-key.ts"
import { holdsDevConfig, realPath, writeDevBunfig } from "./bunfig.ts"
import { devBunfigDefines, openDevConfig } from "./plan.ts"
import { runDev, SHELL_ROUTE, type DevSocketsData } from "./runner.ts"
import { devKeyWarnedFile } from "./runner-protocol.ts"

/** The file of `--config=<file>`, `--config <file>`, `-c=<file>` or `-c <file>` in the flags Bun started with, resolved from `cwd`. */
export function configFlag(execArgv: readonly string[], cwd: string): string | undefined {
  for (const [index, arg] of execArgv.entries()) {
    const value = arg.startsWith("--config=")
      ? arg.slice("--config=".length)
      : arg.startsWith("-c=")
        ? arg.slice("-c=".length)
        : arg === "--config" || arg === "-c"
          ? execArgv[index + 1]
          : undefined
    if (value !== undefined) return resolve(cwd, value)
  }
  return undefined
}

/** Bun reads `--config`, else the `bunfig.toml` of the start directory: either must carry what the generated file does. */
async function startedWithDevConfig(
  file: string,
  changed: boolean,
  cwd: string,
  define: Record<string, string>,
): Promise<boolean> {
  const flagged = configFlag(process.execArgv, cwd)
  if (flagged !== undefined) return !changed && realPath(flagged) === realPath(file)
  const own = Bun.file(join(cwd, "bunfig.toml"))
  return (await own.exists()) && holdsDevConfig(await own.text(), cwd, define)
}

const isHamurSocket = (ws: Bun.ServerWebSocket<unknown>): boolean =>
  (ws.data as { hamur?: unknown } | null | undefined)?.hamur === true
const asHamurSocket = (ws: Bun.ServerWebSocket<unknown>) => ws as unknown as Bun.ServerWebSocket<DevSocketsData>

export async function createDevMiddleware(options: DevMiddlewareOptions = {}): Promise<DevMiddleware> {
  const cwd = process.cwd()
  const rootDir = resolve(options.rootDir ?? ".")
  const runner = { rootDir, overrides: options.overrides }
  const start = await openDevConfig(runner, {})
  const { config } = start.config
  const devDir = join(config.buildDir, "dev")
  // As `hamur dev`: rootDir's dotenv files over those Bun read from the start directory, a variable set outside them over both.
  const fromCwd = await loadedFromDotenv(process.env, cwd)
  const set = Object.fromEntries(Object.entries(process.env).filter(([key, value]) => fromCwd[key] !== value))
  const define = await devBunfigDefines(config, {
    ...process.env,
    ...(await loadedFromDotenv(process.env, rootDir)),
    ...set,
  })
  const { file, changed } = await writeDevBunfig(rootDir, devDir, define)
  if (!(await startedWithDevConfig(file, changed, cwd, define))) {
    throw new DiagnosticError(
      "HAMUR_E1314",
      diagnostic("HAMUR_E1314", { file: relative(cwd, file).split(sep).join("/") }),
    )
  }
  process.env[DEV_KEY_ENV] ??= createAppKey()
  await rm(devKeyWarnedFile(devDir), { force: true })
  const parts = await runDev(runner, start, { embedded: true })
  let closed = false

  return {
    routes: { [SHELL_ROUTE]: parts.shell },
    async fetch(request, server) {
      if (closed) return undefined
      const answer = await parts.fetch(request, server as unknown as Bun.Server<DevSocketsData>)
      return answer === undefined ? null : answer === null ? undefined : answer
    },
    websocket: {
      open: (ws) => (isHamurSocket(ws) ? parts.websocket.open?.(asHamurSocket(ws)) : undefined),
      message: (ws, message) => (isHamurSocket(ws) ? parts.websocket.message?.(asHamurSocket(ws), message) : undefined),
      close: (ws, code, reason) =>
        isHamurSocket(ws) ? parts.websocket.close?.(asHamurSocket(ws), code, reason) : undefined,
    },
    close: () => {
      closed = true
      return parts.close()
    },
  }
}
