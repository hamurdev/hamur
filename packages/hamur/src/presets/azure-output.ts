import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import type { HamurContext } from "../build/context.ts"
import { assetsPath } from "../build/asset-name.ts"
import { buildLogger } from "../log/index.ts"
import { cspHeaderName, headerOnlyPolicy, reportingEndpoints } from "../runtime/csp.ts"
import { hasConstraint, ruleSegments, sortRouteRules } from "../shared/route-rules.ts"
import { rateLimitInMemory } from "./access-rules.ts"
import { headerGuard, cachePaths, splitCacheHeaders } from "./guard-patterns.ts"
import { IMMUTABLE, redirectOf, removedHeaderWarnings, ruleHeaders } from "./vercel-output.ts"
import { diagnostic, DiagnosticError } from "../shared/diagnostics/index.ts"

const SWA_FILE = "staticwebapp.config.json"
const SWA_LIMIT = 20 * 1024
const SWA_API_RUNTIME = "node:26"
const SWA_FALLBACK = "/api/server"
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]
const EXTENSION_BUNDLE = { id: "Microsoft.Azure.Functions.ExtensionBundle", version: "[4.0.0, 5.0.0)" }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const FUNCTIONS = `import { app } from "@azure/functions";
import { handler } from "./index.mjs";

app.http("server", { route: "{*path}", methods: ${JSON.stringify(METHODS)}, authLevel: "anonymous", handler });
`

/** The Functions v4 app of `.output/server`: `host.json` (no route prefix outside Static Web Apps), `package.json` with `main`, and `functions.mjs`, which registers the one function. */
async function writeFunctionsApp(hamur: HamurContext, swa: boolean): Promise<void> {
  const dir = join(hamur.options.outputDir, "server")
  const host = {
    version: "2.0",
    extensionBundle: EXTENSION_BUNDLE,
    ...(swa ? {} : { extensions: { http: { routePrefix: "" } } }),
  }
  await Bun.write(join(dir, "host.json"), `${JSON.stringify(host, null, 2)}\n`)
  await Bun.write(
    join(dir, "package.json"),
    `${JSON.stringify({ name: "hamur-azure-functions", private: true, type: "module", main: "functions.mjs", dependencies: { "@azure/functions": "^4.0.0" } }, null, 2)}\n`,
  )
  await Bun.write(join(dir, "functions.mjs"), FUNCTIONS)
}

/** The SWA route paths of a rule pattern: a `*` or `:name` segment and `**` only as the last segment (SWA wildcards end a path); `undefined` where it cannot be written. */
export function swaPaths(pattern: string, baseURL: string): string[] | undefined {
  if (hasConstraint(pattern)) return undefined
  const segments = ruleSegments(pattern)
  let path = baseURL.replace(/\/+$/, "")
  for (const [index, segment] of segments.entries()) {
    const last = index === segments.length - 1
    if (segment.kind === "static") path += `/${segment.text}`
    else if (segment.kind === "rest" && last) return [path || "/", `${path}/*`]
    else if (segment.kind === "one" && last) path += "/*"
    else return undefined
  }
  return [path || "/"]
}

/** A redirect SWA can write: its target is a literal, since a route's `redirect` captures nothing. */
const literal = (to: string) => !/\*\*|\/:[A-Za-z_]/.test(to)

interface SwaRoute {
  route: string
  redirect?: string
  statusCode?: number
  headers?: Record<string, string>
}

const configText = (config: unknown) => JSON.stringify(config, null, 2) + "\n"

function routeEntries(hamur: HamurContext, config: Record<string, unknown>, own: unknown[]) {
  const { baseURL } = hamur.options.app
  const warnings: string[] = []
  const groups: { pattern: string; files: SwaRoute[]; broad: SwaRoute[] }[] = []
  const assets = assetsPath(hamur)
  const guard = headerGuard(hamur)
  if (assets && !guard?.meets(`/${assets}**`)) {
    const route = `${baseURL.replace(/\/+$/, "")}/${assets}*`
    groups.push({ pattern: route, files: [], broad: [{ route, headers: { "Cache-Control": IMMUTABLE } }] })
  }
  for (const [pattern, rule] of sortRouteRules(hamur.routeRules).toReversed()) {
    const all = ruleHeaders(rule)
    const { cache, others: headers } = splitCacheHeaders(all)
    const redirect = redirectOf(rule, hamur, pattern)
    if (!Object.keys(all).length && !redirect) continue
    const paths = swaPaths(pattern, baseURL)
    if (!paths) {
      warnings.push(
        `Route rule ${JSON.stringify(pattern)} is not written to ${SWA_FILE}: a wildcard ends a Static Web Apps route, and a constraint or an optional segment cannot be written; the function applies it to the requests it answers`,
      )
      continue
    }
    const written = redirect && literal(redirect.to) ? redirect : undefined
    if (redirect && !written)
      warnings.push(
        `Route rule ${JSON.stringify(pattern)} redirect is not written to ${SWA_FILE}: a route's redirect has no wildcard or param in its target; the function answers it`,
      )
    const action = written ? { redirect: written.to, statusCode: written.status } : {}
    const files = Object.keys(cache).length
      ? cachePaths(hamur, pattern).map((route) => ({ route, headers: all, ...action }))
      : []
    const broad =
      written || Object.keys(headers).length
        ? paths.map((route) => ({ route, ...action, ...(Object.keys(headers).length ? { headers } : {}) }))
        : []
    groups.push({ pattern, files, broad })
  }
  // SWA applies the first match. Budget all required routes before adding a rule's file entries.
  const included = new Set<string>()
  const routes = () => {
    const seen = new Set<string>()
    const result = [...own]
    for (const group of groups)
      for (const item of included.has(group.pattern) ? [...group.files, ...group.broad] : group.broad) {
        if (seen.has(item.route)) continue
        seen.add(item.route)
        result.push(item)
      }
    return result
  }
  for (const { pattern, files } of groups) {
    if (!files.length) continue
    included.add(pattern)
    const size = new TextEncoder().encode(configText({ ...config, routes: routes() })).length
    if (size > SWA_LIMIT) {
      warnings.push(
        `Route rule ${JSON.stringify(pattern)} would make ${SWA_FILE} ${size} bytes (limit ${SWA_LIMIT}). Its file cache headers are omitted.`,
      )
      included.delete(pattern)
    }
  }
  return { routes: routes(), warnings }
}

function globalHeaders(hamur: HamurContext): Record<string, string> {
  const headers: Record<string, string> = { ...hamur.options.server.securityHeaders }
  const { csp } = hamur.options.server
  const policy = csp ? headerOnlyPolicy(csp) : undefined
  if (csp && policy) {
    headers[cspHeaderName(csp.reportOnly)] = policy
    for (const [name, value] of reportingEndpoints(csp)) headers[name] = value
  }
  return headers
}

async function ownConfig(hamur: HamurContext): Promise<Record<string, unknown>> {
  for (const dir of [hamur.options.publicDir, hamur.options.rootDir]) {
    const file = Bun.file(join(dir, SWA_FILE))
    if (!(await file.exists())) continue
    let parsed: unknown
    try {
      parsed = JSON.parse(await file.text())
    } catch (error) {
      throw new DiagnosticError(
        "HAMUR_E2140",
        diagnostic("HAMUR_E2140", { file: join(dir, SWA_FILE), reason: (error as Error).message }),
      )
    }
    if (!isRecord(parsed))
      throw new DiagnosticError("HAMUR_E2130", diagnostic("HAMUR_E2130", { file: join(dir, SWA_FILE) }))
    return parsed
  }
  return {}
}

/** The app's own `staticwebapp.config.json` with Hamur's keys added; every key of the app's file stays, its `routes` come first and its `navigationFallback`, `globalHeaders` entries and `platform.apiRuntime` win. */
export async function swaConfig(hamur: HamurContext): Promise<{ config: Record<string, unknown>; warnings: string[] }> {
  const own = await ownConfig(hamur)
  if (own.routes !== undefined && !Array.isArray(own.routes))
    throw new DiagnosticError(
      "HAMUR_E2167",
      diagnostic("HAMUR_E2167", { file: SWA_FILE, key: "routes", kind: "an array" }),
    )
  for (const key of ["globalHeaders", "platform", "navigationFallback"])
    if (own[key] !== undefined && !isRecord(own[key]))
      throw new DiagnosticError("HAMUR_E2167", diagnostic("HAMUR_E2167", { file: SWA_FILE, key, kind: "an object" }))
  const config = {
    ...own,
    routes: (own.routes ?? []) as unknown[],
    navigationFallback: own.navigationFallback ?? { rewrite: SWA_FALLBACK, exclude: [] },
    globalHeaders: { ...globalHeaders(hamur), ...(own.globalHeaders as Record<string, string> | undefined) },
    platform: {
      ...(own.platform as Record<string, unknown> | undefined),
      apiRuntime: (own.platform as { apiRuntime?: unknown } | undefined)?.apiRuntime ?? SWA_API_RUNTIME,
    },
  }
  const { routes, warnings } = routeEntries(hamur, config, config.routes)
  config.routes = routes
  if (own.navigationFallback !== undefined)
    warnings.push(
      `${SWA_FILE} sets navigationFallback, so it is kept: a request that matches no file reaches the function only through a route that rewrites to ${SWA_FALLBACK}`,
    )
  return { config, warnings }
}

/** `azure-functions`: the Functions app in `.output/server`; the public files are not served. */
export async function finalizeAzureFunctions(hamur: HamurContext): Promise<void> {
  await rateLimitInMemory(hamur, "azure-functions")
  await writeFunctionsApp(hamur, false)
  buildLogger("hamur").info(
    `azure-functions: ${join(hamur.options.outputDir, "public")} is not served by the function; put it on Blob Storage or a CDN, and deploy ${join(hamur.options.outputDir, "server")} as the function app (func azure functionapp publish)`,
  )
}

/** `azure-swa`: the Functions app in `.output/server` and `staticwebapp.config.json` in `.output/public`. */
export async function finalizeAzureSwa(hamur: HamurContext): Promise<void> {
  await rateLimitInMemory(hamur, "azure-swa")
  await writeFunctionsApp(hamur, true)
  const { config, warnings } = await swaConfig(hamur)
  const text = configText(config)
  const size = new TextEncoder().encode(text).length
  if (size > SWA_LIMIT)
    throw new DiagnosticError("HAMUR_E2141", diagnostic("HAMUR_E2141", { file: SWA_FILE, size, limit: SWA_LIMIT }))
  const dir = join(hamur.options.outputDir, "public")
  await mkdir(dir, { recursive: true })
  await Bun.write(join(dir, SWA_FILE), text)
  const log = buildLogger("hamur")
  for (const warning of warnings) log.warn(diagnostic("HAMUR_W2081", warning))
  for (const warning of removedHeaderWarnings(hamur, "azure-swa")) log.warn(diagnostic("HAMUR_W2067", warning))
}
