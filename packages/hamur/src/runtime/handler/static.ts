import { strictMismatch } from "../../app/params.ts"
import type { RouteTable, TableMatch } from "../../app/routes.ts"
import type { RouteRule } from "../../config/types.ts"
import { MalformedPathError } from "../../router/index.ts"
import { answerCors } from "../../server/cors.ts"
import { discard } from "../../server/deadline.ts"
import { skipsCaches } from "../../server/draft.ts"
import { runtimeInfo, type HamurEvent, type RuntimeInfo } from "../../server/event.ts"
import { requireFileAccess } from "../../server/file-access.ts"
import { useRuntimeEnv } from "../../server/runtime-env.ts"
import { corsPlan } from "../../shared/cors-plan.ts"
import { DiagnosticError } from "../../shared/diagnostic-link.ts"
import { HAMUR_E2122 } from "../../shared/diagnostics/server/HAMUR_E2122.ts"
import { isFullPayload, isPrerender } from "../../shared/prerender.ts"
import { decodeSegment } from "../../shared/route-rules.ts"
import {
  contentType,
  publicNames,
  resolveStaticPath,
  servePublic,
  staticCandidates,
  type StaticOptions,
} from "../../shared/static.ts"
import { locationHeaders, redirectedForm, redirectTarget, stripBase, type TrailingSlash } from "../../shared/url.ts"
import type { Pass } from "./dispatch.ts"
import { withCorsHeaders, withStepHeaders } from "./response.ts"

const HTML = /^text\/html/i
const PAYLOAD_FILE = /\/_payload\.json(?:\.(?:br|zst|gz))?$/

/** What the static step reads; it sets nothing here, and only the CORS headers of a file under a `cors` rule on `event.response`. */
export interface StaticContext {
  table: RouteTable
  baseURL: string
  builtBaseURL: string
  baseMoved: boolean
  /** The built assets' prefix under the build's base, when the base moved at run time. */
  builtAssets: string | undefined
  files: Pick<StaticOptions, "read" | "assetsPath" | "table"> | undefined
  /** The files under an access rule that the build moved out of the directory the platform serves. */
  guardedFiles: Pick<StaticOptions, "read" | "assetsPath" | "table"> | undefined
  assetsBinding: boolean
  forTenant: (event: HamurEvent) => boolean
  trailingSlash: TrailingSlash
}

/**
 * Whether a file may answer a path of the URL: by the names of the files the build listed, and always where nothing lists them. The
 * step still asks the disk, since a listed file may be gone.
 */
export function fileNames({
  files,
  guardedFiles,
  assetsBinding,
  baseURL,
  builtBaseURL,
  builtAssets,
}: Omit<StaticContext, "table" | "baseMoved" | "forTenant" | "trailingSlash">): (path: string) => boolean {
  const readers = [files, guardedFiles].filter((reader) => reader !== undefined)
  if (assetsBinding) return () => true
  const listedNames: string[] = []
  for (const reader of readers) {
    if (!reader.table) return () => true
    publicNames(reader.table, listedNames)
  }
  const names = new Set(listedNames)
  if (names.size === 0) return () => false
  const listed = (path: string, base: string) => {
    const below = stripBase(path, base)
    return below !== undefined && names.has(decodeSegment(below))
  }
  return (path) =>
    listed(path, baseURL) || (builtAssets !== undefined && path.startsWith(builtAssets) && listed(path, builtBaseURL))
}

export async function lookUpFile({
  context: { staticContext: context },
  request,
  event,
  url,
  rule,
  rewrite,
  guardsFile,
  devEndpoint,
}: Pass): Promise<Response | undefined> {
  if (devEndpoint) return undefined
  const answer =
    (rewrite ? undefined : slashAnswer(context, request, event, url)) ??
    (await fileAnswer(context, request, event, url, guardsFile))
  if (!answer) return undefined
  if (rewrite) return withStepHeaders(answer, event)
  return withRuleCors(answer, event, rule)
}

/**
 * The redirect to the form `app.trailingSlash` gives the address of a prerendered page, whose file would answer both. A request whose
 * page renders on demand gets it from the step of the pages.
 */
function slashAnswer(context: StaticContext, request: Request, event: HamurEvent, url: URL): Response | undefined {
  const { baseURL, trailingSlash, files, guardedFiles, baseMoved } = context
  const to = redirectedForm(url.pathname, baseURL, trailingSlash)
  if (to === undefined || (request.method !== "GET" && request.method !== "HEAD")) return undefined
  const below = stripBase(url.pathname, baseURL)
  if (below === undefined) return undefined
  const names = staticCandidates(below)
  const found = [guardedFiles?.table, files?.table]
    .flatMap((table) => names.map((name) => (table && Object.hasOwn(table, name) ? table[name] : undefined)))
    .find((file) => file !== undefined)
  if (!found?.page || baseMoved || skipsCaches(event) || context.forTenant(event)) return undefined
  return new Response(null, { status: 308, headers: locationHeaders(redirectTarget(`${to}${url.search}`)) })
}

/** A file's answer with the headers of the rule's `cors`. */
export function withRuleCors(answer: Response, event: HamurEvent, rule: RouteRule): Response {
  if (!rule.cors) return answer
  answerCors(event, corsPlan(rule.cors))
  return withCorsHeaders(answer, event)
}

/**
 * The file that answers the request: from `guardedFiles` under the run-time base, then from `files` under it and then the build's, or
 * from the `ASSETS` binding. `guarded`: an access rule covers the path, so the answer is `private`.
 */
async function fileAnswer(
  context: StaticContext,
  request: Request,
  event: HamurEvent,
  url: URL,
  guarded: boolean,
): Promise<Response | undefined> {
  // The crawl asks for a page's whole payload once the page's own file is on disk.
  if (isFullPayload(request)) return undefined
  const { files, guardedFiles, baseURL, builtBaseURL, builtAssets, assetsBinding } = context
  const fromFiles = async (options: StaticOptions) =>
    (await staticAnswer(context, request, event, url, { ...options, baseURL })) ??
    (builtAssets && url.pathname.startsWith(builtAssets)
      ? await staticAnswer(context, request, event, url, { ...options, baseURL: builtBaseURL })
      : undefined)
  // no rule runs for a path outside the run-time base, so a guarded file is never looked up under the build's
  const found = guardedFiles
    ? await staticAnswer(context, request, event, url, { ...guardedFiles, baseURL, guarded: true })
    : undefined
  if (found) return found
  return files
    ? await fromFiles({ ...files, guarded })
    : assetsBinding
      ? await bindingAnswer(context, request, event, url)
      : undefined
}

/** Whether any page matches the path, a catch-all included. */
function pageMatches({ table }: StaticContext, url: URL): boolean {
  try {
    return table.match(url.pathname) !== undefined
  } catch (error) {
    if (error instanceof MalformedPathError) return false
    throw error
  }
}

/**
 * The static step. For a request that skips caches (draft mode, `bypassCache`) an HTML file at a path a page matches is a prerendered page, which renders on demand
 * instead. The build's table tells it apart by name; where there is none, a probe without the conditional headers does, since a 304
 * carries no content type. Other files are served as they are.
 */
async function staticAnswer(
  context: StaticContext,
  request: Request,
  event: HamurEvent,
  url: URL,
  options: StaticOptions,
): Promise<Response | undefined> {
  const { table } = options
  if (
    table &&
    strictMismatch(url.pathname, context.trailingSlash === "strict") &&
    stripBase(url.pathname, options.baseURL ?? "/") !== "/"
  )
    options = withoutFiles(options, (name) => Object.hasOwn(table, name) && table[name]?.page === true)
  if (isPrerender(request)) options = withoutHtmlSibling(url, options)
  const tenant = context.forTenant(event)
  if (!skipsCaches(event) && !context.baseMoved && !tenant) return servePublic(request, options)
  if (PAYLOAD_FILE.test(url.pathname)) return undefined
  if (table) {
    const rendered = (name: string) =>
      Object.hasOwn(table, name) && HTML.test(contentType(name)) && pageMatches(context, url)
    return servePublic(request, withoutFiles(options, rendered))
  }
  const headers = new Headers(request.headers)
  for (const name of ["if-none-match", "if-modified-since", "if-range", "range"]) headers.delete(name)
  const probe = await servePublic(new Request(request.url, { method: "HEAD", headers }), options)
  if (probe && HTML.test(probe.headers.get("content-type") ?? "") && pageMatches(context, url)) return undefined
  return probe ? servePublic(request, options) : undefined
}

function withoutFiles(options: StaticOptions, skip: (name: string) => boolean): StaticOptions {
  return { ...options, read: (name) => (skip(name) ? Promise.resolve(undefined) : options.read(name)) }
}

/** A prerender never answers `<path>` with a public `<path>.html`; the page renders, and the keep rule decides its own file. */
function withoutHtmlSibling(url: URL, options: StaticOptions): StaticOptions {
  const below = stripBase(url.pathname, options.baseURL ?? "/")
  const path = below === undefined || below === "/" ? undefined : resolveStaticPath(below.replace(/\/$/, ""))
  if (path === undefined) return options
  const sibling = `${path}.html`
  return withoutFiles(options, (name) => name === sibling)
}

function isAssetBinding(value: unknown): value is { fetch(request: Request): Promise<Response> } {
  return (
    value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    typeof Reflect.get(value, "fetch") === "function"
  )
}

/** The static step on a Worker whose `assets.run_worker_first` sent the request here: the binding's answer, a miss left to the next step. */
async function bindingAnswer(
  context: StaticContext,
  request: Request,
  event: HamurEvent,
  url: URL,
): Promise<Response | undefined> {
  if (request.method !== "GET" && request.method !== "HEAD") return undefined
  const below = stripBase(url.pathname, context.baseURL)
  // 404.html is the platform's answer to a miss, not a page
  if (below === undefined || /^\/404\/?$/.test(below) || !staticCandidates(below).length) return undefined
  const binding = runtimeInfo(event).env?.ASSETS
  if (!isAssetBinding(binding)) return undefined
  const draft = skipsCaches(event) || context.forTenant(event)
  if (draft && PAYLOAD_FILE.test(url.pathname)) return undefined
  let asked = request
  if (draft) {
    const headers = new Headers(request.headers)
    for (const name of ["if-none-match", "if-modified-since", "if-range", "range"]) headers.delete(name)
    asked = new Request(request, { headers })
  }
  const answer = await binding.fetch(asked)
  if (
    answer.status === 404 ||
    (draft && HTML.test(answer.headers.get("content-type") ?? "") && pageMatches(context, url))
  ) {
    discard(answer)
    return undefined
  }
  return answer
}

export interface PageFiles {
  files: Pick<StaticOptions, "read" | "assetsPath"> | undefined
  guardedFiles: Pick<StaticOptions, "read" | "assetsPath"> | undefined
  runtime: RuntimeInfo
  baseURL: string
}

/** A file-only page whose URL reached the server: the file a request from outside gets for the page's canonical path, else a 500 that names the missing file. */
export async function fileOnlyAnswer(
  context: PageFiles,
  event: HamurEvent,
  url: URL,
  page: TableMatch,
): Promise<Response> {
  const { baseURL, files, guardedFiles, runtime } = context
  const asked = new URL(url)
  asked.search = ""
  if (page.canonical) asked.pathname = `${baseURL.replace(/\/+$/, "")}${page.canonical}`
  const request = new Request(asked, {
    method: event.method === "HEAD" ? "HEAD" : "GET",
    headers: event.request.headers,
  })
  // the request met the rules of the path it wrote, not those of the canonical one
  if (guardedFiles && page.canonical) await requireFileAccess(event, page.canonical)
  let answer = guardedFiles ? await servePublic(request, { ...guardedFiles, baseURL, guarded: true }) : undefined
  if (answer) return answer
  if (files) answer = await servePublic(request, { ...files, baseURL })
  else if (runtime.name === "cloudflare") {
    // An in-process $fetch has no env of its own; the platform's env holds the binding.
    const binding = runtimeInfo(event).env?.ASSETS ?? Reflect.get(useRuntimeEnv(), "ASSETS")
    if (isAssetBinding(binding)) {
      answer = await binding.fetch(request)
      if (answer.status === 404) {
        discard(answer)
        answer = undefined
      }
    }
  }
  if (answer) return answer
  throw new DiagnosticError(HAMUR_E2122, { path: asked.pathname })
}
