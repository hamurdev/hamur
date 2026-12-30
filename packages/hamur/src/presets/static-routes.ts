import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { createRouteRules, type RouteRuleTable } from "../shared/route-rules.ts"
import { answerFile, embeddedFile, staticHeaders } from "../shared/static.ts"
import type { Manifest } from "../build/context.ts"
import { chunkClosure, indexChunks } from "../runtime/chunk-closure.ts"
import type { PublicAssets } from "./public-assets.ts"
import type { SocketBinding } from "../server/websocket.ts"
import type { staticEncoder } from "./encode.ts"

/** What the bun entry needs to register the shared client files as `Bun.serve` `routes`. */
export interface StaticRoutesOption {
  /** The public directory and the table `public-assets.json` beside the server entry. */
  dir: URL
  table: PublicAssets["files"] | undefined
  /** The shared client files, the ones every page loads, by path below the public directory, in the order they are registered. */
  files: string[]
  baseURL: string
  /** The build assets directory below the public directory, e.g. `_hamur/`. */
  assetsPath: string
  /** `server.staticRoutesMax`: bytes of file content registered in total. */
  max: number
  /** The resolved `server.securityHeaders`, which the handler adds to every answer. */
  securityHeaders: Record<string, string>
  /** The route rule table; a file any rule can match stays on the handler. */
  rules?: RouteRuleTable
  /** `app.caseSensitive`, by which the rules match. */
  caseSensitive: boolean
}

const METHODS = ["POST", "PUT", "DELETE", "PATCH", "OPTIONS"] as const
const SAFE_PATH = /^[A-Za-z0-9._~/-]+$/

type Fallback = (
  request: Request,
  server: Bun.Server<SocketBinding>,
) => Promise<Response | undefined> | Response | undefined
export type StaticRoutes = Record<string, Partial<Record<Bun.Serve.HTTPMethod, Fallback>>>

/**
 * The shared client files of a build, by path below the public directory: the client entry, then the JS, with the files it imports
 * statically, and the CSS of the app modules, the browser plugins and `app/app`, then the global CSS, each once. A URL outside `publicPath` is left out.
 */
export function sharedClientFiles(manifest: Manifest, assetsPath: string): string[] {
  const publicPath = manifest.publicPath ?? ""
  const indexed = indexChunks(manifest)
  const urls = [manifest.entry]
  for (const group of [manifest.app, manifest.plugins, manifest.root])
    if (group) urls.push(...chunkClosure(indexed, group.js), ...group.css)
  urls.push(...manifest.css)
  const files = new Set<string>()
  for (const url of urls)
    if (url && url.startsWith(publicPath)) files.add(`${assetsPath}${url.slice(publicPath.length)}`)
  return [...files]
}

/** Register shared client files in manifest order up to the byte limit. A rule or a precompressed variant needs the full handler. */
export function staticRoutes(
  option: StaticRoutesOption,
  fallback: Fallback,
  encode?: ReturnType<typeof staticEncoder>,
): StaticRoutes {
  const routes: StaticRoutes = {}
  if (option.max <= 0 || !option.files.length) return routes
  const rules =
    option.rules && Object.keys(option.rules).length ? createRouteRules(option.rules, option.caseSensitive) : undefined
  const dir = fileURLToPath(option.dir)
  const prefix = option.baseURL.endsWith("/") ? option.baseURL : `${option.baseURL}/`
  const { table } = option
  if (!table) return routes
  let total = 0
  for (const path of option.files) {
    const asset = Object.hasOwn(table, path) ? table[path] : undefined
    if (
      !asset ||
      Object.hasOwn(routes, `${prefix}${path}`) ||
      !path.startsWith(option.assetsPath) ||
      asset.encodings?.length ||
      !SAFE_PATH.test(path) ||
      total + asset.size > option.max
    )
      continue
    if (
      rules &&
      (["GET", "HEAD"].some((method) => Object.keys(rules.match(`/${path}`, { method }).rule).length > 0) ||
        rules.variants(`/${path}`).some((rule) => Object.keys(rule).length > 0))
    )
      continue
    let bytes: Uint8Array<ArrayBuffer>
    try {
      bytes = new Uint8Array(readFileSync(dir + path))
    } catch {
      continue
    }
    if (bytes.length !== asset.size) continue
    const file = embeddedFile(
      path,
      { size: asset.size, mtimeMs: Bun.file(dir + path).lastModified, etag: asset.etag },
      () => new Blob([bytes]),
    )
    const headers = staticHeaders(path, file, option.assetsPath)
    total += asset.size
    headers.set("accept-ranges", "bytes")
    headers.set("content-length", String(asset.size))
    for (const [name, value] of Object.entries(option.securityHeaders)) if (!headers.has(name)) headers.set(name, value)
    const prepared = { body: file, headers }
    const plain = (request: Request) => answerFile(request, file, prepared)
    const answer = encode ? encode(bytes, prepared, plain) : plain
    const methods: Partial<Record<Bun.Serve.HTTPMethod, Fallback>> = { GET: answer, HEAD: answer }
    for (const method of METHODS) methods[method] = fallback
    routes[`${prefix}${path}`] = methods
  }
  return routes
}
