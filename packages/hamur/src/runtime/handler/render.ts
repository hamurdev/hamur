import type { DocumentContext } from "./document.ts"
import { respond, pageDocument, buildShell, type PageOutput } from "./page-document.ts"
import type { AdapterServerEntry, Payload, RenderContext, RenderResult, ResolvedRoute } from "../../adapter/types.ts"
import type { RouteRule } from "../../config/types.ts"
import type { AppConfigs, AppContext } from "../../app/app.ts"
import type { DocumentTemplate } from "../../shared/document-template.ts"
import type { ServerHooks } from "../../server/plugin.ts"
import { pluginsRan } from "../../app/plugin.ts"
import type { AppHooks } from "../../app/hooks.ts"
import type { Manifest } from "../../build/context.ts"
import type { Logger } from "../../log/logger.ts"
import type { ServerMetrics } from "../../server/telemetry/metrics.ts"
import type { SiteConfig } from "../../shared/site.ts"
import type { ErrorPhase, ErrorReporter } from "../../server/error-context.ts"
import type { createPayloadSecretCheck } from "../../shared/payload-secrets.ts"
import { type DeferredWrite, type PayloadTypes, stringify } from "../../shared/serialize.ts"
import { diagnostic, DiagnosticError } from "../../shared/diagnostic-link.ts"
import { HAMUR_E2106 } from "../../shared/diagnostics/server/HAMUR_E2106.ts"
import { HAMUR_E2122 } from "../../shared/diagnostics/server/HAMUR_E2122.ts"
import { HAMUR_W2016 } from "../../shared/diagnostics/server/HAMUR_W2016.ts"
import { HAMUR_W2018 } from "../../shared/diagnostics/server/HAMUR_W2018.ts"
import {
  boundaryCatch,
  boundaryTree,
  type createNotFoundTable,
  dataOnlyTree,
  emptySlots,
  errorRoute,
  failureId,
  type FixedSource,
  type LazyRoute,
  type AppRootLoader,
  type LayoutMap,
  type PageModule,
  appRootOf,
  layoutName,
  loadAppRoot,
  loadBoundaries,
  loadLayout,
  loadPending,
  loadSlots,
  loadTemplates,
  loadNotFound,
  metaHeads,
  type NotFoundLoader,
  type NotFoundMatch,
  notFoundMeta,
  notFoundTree,
  pageNameOf,
  refuseUnlisted,
  renderTree,
  resolveSearch,
  type RouteFailure,
  type ShownFailure,
  slotEntryNames,
  type SlotErrors,
  slotKey,
  type TableMatch,
  toResolvedRoute,
  withOutlets,
} from "../../app/routes.ts"
import {
  payloadScript,
  replaceDeferred,
  resolveScript,
  type RootElement,
  type SpeculationKind,
  type HeldTapsTexts,
  type Subresources,
  swapScript,
  type TeleportElement,
} from "../document.ts"
import { createError, type HamurError } from "../../app/error.ts"
import { stripBase } from "../../shared/url.ts"
import { inputOf, eventStage, type HamurEvent, runtimeInfo, type RuntimeInfo } from "../../server/event.ts"
import { servePublic, type StaticOptions } from "../../shared/static.ts"
import { useRuntimeEnv } from "../../server/runtime-env.ts"
import { withoutFormKey } from "../../app/form.ts"
import { knownShell, chainSsr, type ChainSsr, type SsrMode } from "../ssr-mode.ts"
import {
  isFullPayload,
  isFullRender,
  isPrerender,
  prerenderFields,
  markMiddlewareRedirect,
  shellBuildOf,
} from "../../shared/prerender.ts"
import { scopedApp } from "../../shared/app-id.ts"
import { FILE_ONLY } from "../../shared/file-only.ts"
import { notesOf } from "./notes.ts"
import { inSettleOrder, type ShellContext, type shellStep, storedShell } from "./shell.ts"
import { requestNonce } from "../../server/csp.ts"
import { createRouteContextValues } from "../../app/route-context.ts"
import { abortedError, type MiddlewareRecord, runMiddleware } from "../../app/middleware.ts"
import { type HamurRedirect, isRedirect, isRewrite } from "../../app/redirect.ts"
import { limitSettled } from "../shells.ts"
import { preloadLinks, sendEarlyHints } from "../../server/early-hints.ts"
import { settledOf } from "../../shared/deferred.ts"
import { type DeferredValues, settleWithin, type SettlingValues } from "../deferred.ts"
import { wireStatusText } from "../../server/handler.ts"
import { payloadTypesOf } from "../../app/payload.ts"
import { isDraftRequest } from "../../server/draft.ts"
import { type KeepAliveOption, markKeepAlive } from "../../app/keepalive-key.ts"
import { beginIslandPage } from "../../app/island.ts"
import { taintCheck } from "../../server/taint.ts"
import { inSpan, type RecordingSpan, type TraceState } from "../../server/telemetry/trace.ts"
import { takeCaughtRenderError, takeClientFallbacks } from "../../adapter/boundary.ts"
import { placePrehydrate, placePrehydrateHtml } from "../prehydrate.ts"
import { repeatedPartialNames, repeatedPartialWarning } from "../../app/partial.ts"
import { addServerTiming } from "../../server/telemetry/server-timing.ts"
import { sealResponse } from "../../app/response.ts"
import { restoreFormValues } from "../form-restore.ts"
import { onceKeys } from "../../app/once.ts"
import { dumpHydration } from "../../app/hydration.ts"
import type { Head } from "../../app/head.ts"
import type { CrossOrigin } from "../../shared/csp.ts"
import { refuseReadPage } from "../../server/cache.ts"
import { requireFileAccess } from "../../server/file-access.ts"
import type { Hooks } from "../../hooks/index.ts"
import { cachesAnswers, ruleNoindex } from "../../shared/route-rules.ts"
import { renderDeferred } from "../../app/hydrate-on.ts"
import { documentsSettled, renderedDocumentComponents } from "../../app/document-names.ts"
import { clientDocumentComponents, islandPageRender, planAssets, islandPluginsOf, islandRoute } from "./assets.ts"
import { readPage, type PageReads } from "./reads.ts"
import { reportCaughtRender, pageErrorHooks } from "./errors.ts"

/** What a resumable adapter's client reads of the route before its modules load: the `meta` keys the payload can carry, and the validated `params` and `search`. */
function resumedRoute(
  route: ResolvedRoute,
  types: PayloadTypes | undefined,
): Pick<ResolvedRoute, "meta" | "search"> & Partial<Pick<ResolvedRoute, "params">> {
  const meta = Object.fromEntries(Object.entries(route.meta).filter(([, value]) => carried(value, types)))
  return { meta, ...(carried(route.params, types) ? { params: route.params } : {}), search: route.search }
}

function carried(value: unknown, types: PayloadTypes | undefined): boolean {
  try {
    stringify(value, "meta", undefined, types)
    return true
  } catch {
    return false
  }
}

/** The render of a page's island children when the page's adapter has no `renderComponent`. */
const noRender = (): Promise<{ html: string }> => {
  throw new DiagnosticError(HAMUR_E2106, { adapter: "app's", needs: "an island's children" })
}

/** What a handler's form post leaves for the render of the page. */
export type FormPost = {
  called: string
  state: {
    id: string
    instance?: string
    value?: unknown
    failure?: { status: number; data: unknown }
    error?: HamurError
  }
  status: number
  values: unknown
}

export function hasForeignIslands(
  manifest: Manifest,
  chain: LazyRoute[],
  layout: string | undefined,
  outlet: "page" | "missing",
) {
  const missed = outlet === "missing"
  const hosts = new Set(manifest.foreignIslands)
  if (hosts.has("root") || hosts.has("layout:" + layout) || (missed && hosts.has(":not-found"))) return true
  return chain.some(({ name }) => hosts.has(name) || (missed && hosts.has(name + ":not-found")))
}

export function loadPageLayers(
  { layouts, appRoot }: Pick<PageRenderContext, "layouts" | "appRoot">,
  meta: ResolvedRoute["meta"],
  match: TableMatch,
  at?: number,
) {
  const { chain } = match
  const pending = at === undefined ? undefined : chain[at]
  return Promise.all([
    loadLayout(meta, layouts),
    loadAppRoot(appRootOf(appRoot, meta)),
    loadBoundaries(chain),
    loadTemplates(chain),
    loadSlots(match),
    pending && loadPending(pending),
  ])
}

export interface PageRenderContext {
  dev: boolean
  scripts: boolean
  ssr: SsrMode
  stream: boolean
  resumes: boolean
  renderPreload: boolean
  streamTimeout: number
  appId: string
  rootId: string
  root: RootElement
  teleport: TeleportElement
  crossOrigin: CrossOrigin | false
  adapter: AdapterServerEntry
  adapterName: string | undefined
  loadPage(chain: LazyRoute[]): Promise<PageModule[]>
  layouts: LayoutMap
  appRoot: AppRootLoader | undefined
  rootNotFound: NotFoundLoader | undefined
  notFoundHydrate: "full" | "islands" | undefined
  keepalive: KeepAliveOption | undefined
  islandDirectives: readonly string[]
  spaLoader: { html: string; location: "body" | "within" } | undefined
  env: Record<string, unknown> | undefined
  runtime: RuntimeInfo
  files: Pick<StaticOptions, "read" | "assetsPath"> | undefined
  guardedFiles: Pick<StaticOptions, "read" | "assetsPath"> | undefined
  server: { earlyHints?: boolean }
  cdnCacheHeader: string | undefined
  hooks: Hooks<ServerHooks & AppHooks>
  manifest: Manifest
  baseURL: string
  renderBase: string
  hrefOf: (event: HamurEvent) => RenderContext["href"]
  importMap: string
  subresources: Subresources
  fixedSource: FixedSource | undefined
  notFoundTable: ReturnType<typeof createNotFoundTable>
  documentTemplates: Map<string, DocumentTemplate>
  log: { hamur: Pick<Logger, "warn"> }
  readonly metrics: ServerMetrics | undefined
  readonly serverTiming: boolean
  shellContext: (ShellContext & { step: typeof shellStep }) | undefined
  /** The empty-slot lines `hamur dev` logged, once per slot and URL. */
  warnedSlots: Set<string>
  warnedSsr: Set<string>
  triggerText: string | undefined
  triggerHash?: Promise<string>
  heldTaps: HeldTapsTexts | undefined
  restoreText?: string
  speculation: Record<SpeculationKind, string> | undefined
  speculationHashes: Partial<Record<SpeculationKind, Promise<string>>>
  prefetchURLs: string[]
  deploymentField: { deploymentId?: string }
  baseField: { baseURL?: string }
  buildIdField: () => Promise<{ buildId?: string }>
  routesField: (url: URL) => { routes?: unknown[] }
  /** `payload.path`; `stored`: one answer serves several queries. */
  pathField: (event: HamurEvent, stored?: boolean) => { path?: string }
  originField: (event: HamurEvent) => { origin?: string }
  checkPayloadSecrets: ReturnType<typeof createPayloadSecretCheck> | undefined
  minifyBody: (html: string) => string
  matchRoute: (url: URL) => TableMatch
  findRoute: (url: URL) => TableMatch | undefined
  configsOf: (event: HamurEvent) => { config: AppConfigs }
  siteOf: (event: HamurEvent) => SiteConfig | undefined
  createRequestHead: (
    site: SiteConfig | undefined,
    nonce?: string,
    error?: HamurError,
    url?: URL,
    noindex?: boolean,
  ) => Head
  /** The render shows an error page: the site head of `head` drops its canonical link and `og:url`. */
  showsError: (head: Head) => void
  setupApp: (event: HamurEvent, head?: Head) => Promise<AppContext>
  rewriteOf: (event: HamurEvent) => { from: string; to: string } | undefined
  at: (event: HamurEvent, phase: ErrorPhase) => void
  sampledTrace: (event: HamurEvent) => TraceState | undefined
  answerable: (redirect: HamurRedirect, event: HamurEvent, url: URL) => HamurRedirect
  redirectResponse: (redirect: { to: string; status: number }, headers: Headers) => Response
  readsOf: ShellContext["readsOf"]
  maskRendered: ShellContext["maskRendered"]
  maskedValue: (raw: unknown) => HamurError
  normalizeError: (raw: unknown) => HamurError
  callErrorHook: (error: unknown, event: HamurEvent) => Promise<void>
  report: (raw: unknown, event: HamurEvent, phase: ErrorPhase, options?: Parameters<ErrorReporter>[3]) => Promise<void>
  checkSecrets: (event: HamurEvent, url: URL, text: string) => void
  ignoredWrite: (url: URL) => (message: string) => void
  lateSignedCookie: (url: URL) => (name: string) => void
  writeDecisions: (app: AppContext, event: HamurEvent) => void
  ruleHeaders: (rule: RouteRule) => Array<[string, string | false]>
  documentHooks: { html: boolean; stream: boolean }
  documentMode?: (event: HamurEvent, cached: boolean) => "nonce" | "hash" | undefined
  documentContext: DocumentContext
  payloadTag: (
    event: HamurEvent,
    url: URL,
    payload: unknown,
    nonce: string | undefined,
    app?: AppContext,
    script?: typeof payloadScript,
    deferred?: DeferredWrite,
  ) => string
  noPage: () => HamurError
  tracedMiddleware: (trace: TraceState | undefined) => MiddlewareRecord[]
  notFailedByRedirect: <T>(span: RecordingSpan, work: () => T | Promise<T>) => Promise<T>
}

/** What answers a URL no page matches; a marked request (the static 404 page) gets the root not-found component. */
function notFoundMatch(context: PageRenderContext, url: URL, marked: boolean): NotFoundMatch | undefined {
  const { rootNotFound, baseURL, notFoundTable } = context
  if (marked)
    return (
      rootNotFound && {
        match: {
          chain: [],
          params: {},
          path: stripBase(url.pathname, baseURL) ?? url.pathname,
          readParams: rootNotFound.readParams,
        },
        component: rootNotFound,
      }
    )
  return notFoundTable.match(url.pathname)
}

/** A file-only page whose URL reached the server: the file a request from outside gets for the page's canonical path, else a 500 that names the missing file. */
async function fileOnlyAnswer(
  context: PageRenderContext,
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
    const binding = (runtimeInfo(event).env?.ASSETS ??
      (useRuntimeEnv() as unknown as Record<string, unknown>).ASSETS) as
      { fetch(request: Request): Promise<Response> } | undefined
    if (typeof binding?.fetch === "function") {
      answer = await binding.fetch(request)
      if (answer.status === 404) {
        await answer.body?.cancel().catch(() => {})
        answer = undefined
      }
    }
  }
  if (answer) return answer
  throw new DiagnosticError(HAMUR_E2122, { path: asked.pathname })
}

/** The page terminal carries its match. A cache fill, a form post and the two not-found stages enter independently. */
export interface PageRequest {
  page?: TableMatch
  cached?: boolean
  formPost?: FormPost
  marked?: boolean
  lostOnly?: boolean
}

export type RenderPage = (event: HamurEvent, rule: RouteRule, request?: PageRequest) => Promise<Response>

export async function pageResponse(
  pageContext: PageRenderContext,
  event: HamurEvent,
  rule: RouteRule,
  request: PageRequest = {},
): Promise<Response> {
  const page = await resolvePage(pageContext, event, rule, request)
  if (page instanceof Response) return page
  const started = await startPage(pageContext, event, rule, page, request)
  if (started instanceof Response) return started
  const reads = await readPage(pageContext, event, page, started)
  if (reads instanceof Response) return reads
  let handedOff = false
  try {
    const errors = await pageErrors(pageContext, event, page, started, reads, request.formPost)
    const view = { page, started, reads, errors }
    const data = await pagePayload(pageContext, event, rule, view, request)
    const rendered = await renderPage(pageContext, event, rule, view, data, request)
    if (rendered instanceof Response) return rendered
    const document = await pageDocument(pageContext, event, rule, view, data, rendered, request.cached ?? false)
    if (page.building) return await buildShell(pageContext, page, started, reads, rendered, document, page.building)
    if (!document.pending?.length && !rendered.result.deferred?.length)
      return respond(pageContext.documentContext, rendered.result, document.parts, document.options)
    handedOff = true
    return await streamPage(pageContext, event, started, reads, rendered, document)
  } finally {
    if (!handedOff) reads.deferred?.stop()
  }
}

export interface PageView {
  readonly page: LoadedPage
  readonly started: StartedPage
  readonly reads: PageReads
  readonly errors: PageErrors
}

export type LoadedPage = Exclude<Awaited<ReturnType<typeof resolvePage>>, Response>

async function resolvePage(
  pageContext: PageRenderContext,
  event: HamurEvent,
  rule: RouteRule,
  { page: matched, formPost, marked = false, lostOnly = false }: PageRequest,
) {
  const url = withoutFormKey(new URL(inputOf(event).url))
  const href = pageContext.hrefOf(event)
  const matchedPage =
    matched && matched.path === stripBase(url.pathname, pageContext.baseURL)
      ? matched
      : marked || lostOnly
        ? undefined
        : formPost
          ? pageContext.matchRoute(url)
          : pageContext.findRoute(url)
  const lost = matchedPage ? undefined : notFoundMatch(pageContext, url, marked)
  const match = matchedPage ?? lost?.match
  if (!match) throw pageContext.noPage()
  const { chain } = match

  const leaf = chain.at(-1)
  const island = leaf ? leaf.islands === true : pageContext.notFoundHydrate === "islands"
  const file = leaf?.file ?? leaf?.name ?? ""
  const islandPage = island ? { file: file.slice(file.lastIndexOf("/app/") + 1) } : undefined
  const full = isFullPayload(inputOf(event))
  const base = rule.ssr ?? (pageContext.ssr || isFullRender(inputOf(event)))
  const shell = islandPage || full ? undefined : knownShell(base, chain)
  const modules = shell ?? (await pageContext.loadPage(chain))
  if (pageContext.metrics && leaf) eventStage(event).route = leaf.path
  if (pageContext.dev) {
    for (const line of emptySlots(match)) {
      if (pageContext.warnedSlots.has(line)) continue
      pageContext.warnedSlots.add(line)
      pageContext.log.hamur.warn(line)
    }
  }
  const resolved = lost && !leaf ? errorRoute(url) : toResolvedRoute(url, match, modules)
  if (lost && !leaf) {
    const own = (shell && lost.component.shellMeta) ?? (await notFoundMeta(lost).catch(() => undefined))
    if (own?.scripts === false) resolved.meta.scripts = false
    if (pageContext.notFoundHydrate === "islands") resolved.meta.hydrate = "islands"
  }
  if (!pageContext.scripts) resolved.meta.scripts = false
  const chosen: ChainSsr = islandPage ? { mode: true, warnings: [] } : chainSsr(base, modules, resolved)
  if (pageContext.dev) {
    for (const line of chosen.warnings) {
      if (pageContext.warnedSsr.has(line)) continue
      pageContext.warnedSsr.add(line)
      pageContext.log.hamur.warn(diagnostic("HAMUR_W2015", line))
    }
  }
  const serverRendered = chosen.mode !== false
  const caught = serverRendered ? boundaryCatch(chain, pageContext.normalizeError) : undefined
  if (matchedPage && pageContext.fixedSource) await refuseUnlisted(matchedPage, pageContext.fixedSource, caught)
  if (matchedPage && !caught?.failure && (leaf?.fileOnly || modules.at(-1)?.default === FILE_ONLY))
    return fileOnlyAnswer(pageContext, event, url, matchedPage)
  const route = serverRendered || full ? await resolveSearch(resolved, modules, caught) : resolved
  const rewritten = pageContext.rewriteOf(event)
  if (rewritten) route.mask = rewritten.from
  const meta = route.meta
  const building = shellBuildOf(inputOf(event))
  if (building && (!pageContext.scripts || meta.scripts === false)) {
    building.refused = `${url.pathname} is script-free, and the holes of a shell are filled by scripts`
    return new Response(null, { status: 500 })
  }
  return {
    url,
    href,
    lost,
    match,
    leaf,
    islandPage,
    full,
    modules,
    chosen,
    serverRendered,
    caught,
    route,
    rewritten,
    building,
  }
}

function storedPage(
  { shellContext }: PageRenderContext,
  event: HamurEvent,
  { building, url }: LoadedPage,
  rule: RouteRule,
  { cached, formPost }: PageRequest,
) {
  if (building || cached || formPost || notesOf(event).pageAsk || isPrerender(inputOf(event))) return
  if (rule.prerender !== "shell" || cachesAnswers(rule) || event.context.htmlLimitedBot === true) return
  if ((event.method !== "GET" && event.method !== "HEAD") || url.search !== "") return
  return shellContext && storedShell(shellContext, url)
}
export type StartedPage = Exclude<Awaited<ReturnType<typeof startPage>>, Response>

async function startPage(
  pageContext: PageRenderContext,
  event: HamurEvent,
  rule: RouteRule,
  page: LoadedPage,
  { cached = false, formPost }: PageRequest,
) {
  const { url, match, route, building } = page
  const { chain } = match
  const meta = route.meta

  const stored = storedPage(pageContext, event, page, rule, { cached, formPost })
  const mode = pageContext.documentMode?.(event, cached)
  const nonce = requestNonce(event)
  const scriptHashes: string[] | undefined = mode === "hash" ? [] : undefined
  const requestHead = pageContext.createRequestHead(pageContext.siteOf(event), nonce, undefined, url, ruleNoindex(rule))
  if (page.leaf?.files) requestHead.push(page.leaf.files, { layer: "files" })
  for (const input of metaHeads(route)) requestHead.push(input, { layer: "route" })

  const before = await pageMiddleware(pageContext, event, page, requestHead)
  if (before instanceof Response) return before
  const { trace, app, metaLayout } = before
  const layout = layoutName(meta, pageContext.layouts)
  const assets = planAssets(pageContext.manifest, chain, layout, pageContext.appId)
  const template = documentTemplateOf(pageContext, meta.document)
  if (building && template && !/^\s*<\/body\s*>/i.test(template.end)) {
    building.refused = `${url.pathname} uses document "${String(meta.document)}", whose body marker is not followed by </body>; the holes of a shell stream after it, as children of <body>`
    return new Response(null, { status: 500 })
  }
  if (building && app) limitSettled(app.asyncData, building, pageContext.streamTimeout)
  event.params = route.params
  if (stored && app && pageContext.shellContext)
    return pageContext.shellContext.step(pageContext.shellContext, event, url, stored, match, chain, route, app)
  const hints =
    pageContext.server.earlyHints &&
    !page.lost &&
    !cached &&
    !page.full &&
    !building &&
    !formPost &&
    !page.islandPage &&
    !isPrerender(inputOf(event)) &&
    event.method === "GET"
      ? preloadLinks(assets(false, slotEntryNames(match)), pageContext.crossOrigin, pageContext.manifest.inline)
      : []
  if (hints.length) sendEarlyHints(event, hints)
  return { requestHead, nonce, mode, scriptHashes, trace, app, metaLayout, layout, template, hints, assets }
}

async function pageMiddleware(pageContext: PageRenderContext, event: HamurEvent, page: LoadedPage, requestHead: Head) {
  const { url, route } = page
  const meta = route.meta
  pageContext.at(event, "middleware")
  const trace = pageContext.sampledTrace(event)
  const answerRedirect = (target: HamurRedirect) =>
    markMiddlewareRedirect(
      pageContext.redirectResponse(pageContext.answerable(target, event, url), new Headers(event.response.headers)),
    )

  let app: AppContext | undefined
  if (page.serverRendered || page.full) {
    try {
      app = await pageContext.setupApp(event, requestHead)
    } catch (error) {
      if (isRedirect(error)) return answerRedirect(error)
      throw error
    }
  }
  const context = createRouteContextValues()
  const metaLayout = meta.layout
  if (app && page.leaf) {
    const target = await runMiddleware(
      pageContext.tracedMiddleware(trace),
      page.modules,
      route,
      undefined,
      { state: app.state, app, event, context },
      page.caught,
    )
    await app.cookies?.flush?.()
    if (target === false) throw abortedError(url.pathname)
    if (isRewrite(target)) throw target
    if (target) return answerRedirect(target)
  }
  return { trace, app, metaLayout }
}

export type PageErrors = Awaited<ReturnType<typeof pageErrors>>

async function pageErrors(
  pageContext: PageRenderContext,
  event: HamurEvent,
  page: LoadedPage,
  started: StartedPage,
  reads: PageReads,
  formPost: FormPost | undefined,
) {
  const { url, lost, match, leaf, caught } = page
  const { requestHead, app } = started
  const { failedSlots } = reads
  const { chain } = match
  const { dev, normalizeError, showsError, callErrorHook, baseURL } = pageContext
  const nothingThrown = lost && caught && !caught.failure
  if (lost && caught && !caught.failure) caught.failure = { index: chain.length, error: createError({ status: 404 }) }
  if (lost && !caught) {
    const missing = createError({ status: 404 })
    await callErrorHook(missing, event)
    event.response.status = 404
    event.response.statusText = wireStatusText(missing)
    await pageErrorHooks(pageContext, missing, event, app)
  }
  const failure = caught?.failure
  if (failure || (lost && !caught)) showsError(requestHead)
  const outlet = lost !== undefined && failure?.index === chain.length
  const caughtBy = async (
    routes: LazyRoute[],
    { index, error: raw }: RouteFailure,
    route: string | undefined,
    scope: "page" | "slot",
  ): Promise<ShownFailure> => {
    const error = normalizeError(raw)
    await callErrorHook(raw, event)
    const stack = dev ? (raw instanceof Error ? raw.stack : error.stack) : undefined
    if (scope === "page") {
      event.response.status = error.status
      event.response.statusText = wireStatusText(error)
    }
    await pageErrorHooks(pageContext, error, event, app)
    return {
      id: failureId(routes, index, error.status),
      error: {
        ...error.toJSON(),
        url: stripBase(url.pathname, baseURL) ?? url.pathname,
        ...(route === undefined ? {} : { route }),
        ...(stack ? { stack } : {}),
      },
    }
  }
  const boundary = failure && (await caughtBy(chain, failure, lost ? undefined : leaf?.name, "page"))
  const slotErrors: SlotErrors = {}
  for (const { slot, failure: failed } of failedSlots) {
    const routes = slot.match.chain
    slotErrors[slotKey(match, slot)] = await caughtBy(routes, failed, routes.at(-1)?.name, "slot")
  }
  if (formPost && !failure) event.response.status = formPost.status
  return { failure, boundary, slotErrors, outlet, nothingThrown }
}

export type PageData = Awaited<ReturnType<typeof pagePayload>>

async function pagePayload(
  pageContext: PageRenderContext,
  event: HamurEvent,
  rule: RouteRule,
  { page, started, reads, errors }: PageView,
  { cached = false, formPost }: PageRequest,
) {
  const { url, serverRendered, route, rewritten } = page
  const { app, metaLayout } = started
  const { loadedAt, readData, failedSlots } = reads
  const { failure, boundary, slotErrors, nothingThrown } = errors
  const meta = route.meta
  const { at, resumes, configsOf, buildIdField, pathField, appId } = pageContext
  at(event, "render")
  const path = pathField(event, cached || cachesAnswers(rule) || undefined)
  const hasReads = Object.keys(readData).length > 0
  const data: Record<string, unknown> = {}
  const payload: Payload = {
    route: resumes && serverRendered ? resumedRoute(route, app && payloadTypesOf(app)) : route.name,
    data,
    ...(hasReads ? { reads: readData } : {}),
    state: {},
    config: configsOf(event).config,
    serverRendered,
    ...(hasReads ? { loadedAt } : {}),
    ...prerenderFields(inputOf(event)),
    ...(isDraftRequest(event) ? { draft: true } : {}),
    ...(await buildIdField()),
    ...pageContext.deploymentField,
    ...pageContext.routesField(url),
    ...(serverRendered || scopedApp(appId) ? path : {}),
    ...pageContext.baseField,
    ...pageContext.originField(event),
    ...(formPost ? { handlerState: formPost.state } : {}),
    ...(rewritten ? { rewrite: rewritten.to } : {}),
  }
  if (event.response.status !== 200) payload.status = event.response.status
  const asked = notesOf(event).pageAsk
  if (asked) {
    asked.payload = payload
    if (failure && !nothingThrown) asked.error = { value: failure.error }
  }
  if (boundary) payload.boundary = boundary
  if (failedSlots.length) payload.slotErrors = slotErrors
  if (meta.layout !== metaLayout) payload.layout = meta.layout
  return { payload, path, data }
}

async function renderMode(
  pageContext: PageRenderContext,
  event: HamurEvent,
  rule: RouteRule,
  { page, started, reads, errors }: PageView,
  { cached = false, formPost }: PageRequest,
) {
  const { lost, match, islandPage, serverRendered, route, building } = page
  const { scriptHashes, app, layout } = started
  const { deferred, runningReads } = reads
  const { failure } = errors
  const { chain } = match
  const { scripts, manifest, stream } = pageContext
  const restorable = typeof formPost?.values === "object" && formPost.values !== null ? formPost.values : undefined
  const bare = !scripts || route.meta.scripts === false
  // An island page's runtime script, stylesheets and payload depend on the islands its whole render wrote.
  // A shell's held values never settle, so its render streams and is read until the adapter waits on them.
  // A page holding a foreign island is sent whole, as its islands' heads, stylesheets and chunks are known only at the end.
  const missed = lost !== undefined || failure !== undefined
  const foreign =
    serverRendered && !islandPage && hasForeignIslands(manifest, chain, layout, missed ? "missing" : "page")
  const streaming =
    building !== undefined ||
    (restorable === undefined && !scriptHashes && !bare && !islandPage && !foreign && (rule.stream ?? stream))
  if (deferred && !building && !(app && serverRendered && streaming && !sentWhole(event, rule, cached))) {
    await deferred.all()
    inputOf(event).signal.throwIfAborted()
    // A read cut off at `app.streamTimeout` never said whether its answer may be kept, so no cache keeps it.
    if (runningReads?.size && !isPrerender(inputOf(event))) refuseReadPage(event)
  }
  if (deferred && building?.settlesReads) await Promise.allSettled(deferred.promises)
  return { streaming, bare, foreign, restorable }
}

type RenderMode = Awaited<ReturnType<typeof renderMode>>

async function pageTree(
  pageContext: PageRenderContext,
  page: LoadedPage,
  errors: PageErrors,
  payload: Payload,
  mode: RenderMode,
) {
  const { url, lost, match, modules, chosen, route } = page
  const { failure, boundary, slotErrors, outlet } = errors
  const { bare } = mode
  const { chain } = match
  const { dev, log, warnedSsr, keepalive } = pageContext
  const cut = chosen.at !== undefined && (!failure || chosen.at < failure.index) ? chosen.at : undefined
  const dataOnlyAt = bare ? undefined : cut
  if (dev && bare && cut !== undefined) {
    const line = diagnostic(HAMUR_W2016, {
      name: pageNameOf(modules[cut]!) ?? chain[cut]!.name,
      path: url.pathname,
    })
    if (!warnedSsr.has(line)) {
      warnedSsr.add(line)
      log.hamur.warn(line)
    }
  }
  const [layout, root, boundaries, templates, slots, placeholder] = await loadPageLayers(
    pageContext,
    route.meta,
    match,
    dataOnlyAt,
  )

  let tree
  if (dataOnlyAt !== undefined) {
    payload.dataOnly = chain[dataOnlyAt]?.name
    tree = dataOnlyTree(match, modules, layout, root, boundaries, templates, route, dataOnlyAt, placeholder)
  } else if (outlet && lost && boundary) {
    tree = notFoundTree(
      match,
      modules,
      layout,
      root,
      boundaries,
      await loadNotFound(lost),
      boundary.error,
      async () => {},
    )
  } else if (failure && boundary) {
    tree = boundaryTree(match, modules, layout, root, boundaries, failure.index, boundary.error, async () => {})
  } else {
    tree = renderTree(match, modules, layout, root, boundaries, templates, route)
  }
  return withOutlets(markKeepAlive(tree, route, keepalive), match, slots, route, undefined, { errors: slotErrors })
}

function startIslands(
  pageContext: PageRenderContext,
  event: HamurEvent,
  page: LoadedPage,
  started: StartedPage,
  mode: RenderMode,
  app: AppContext,
) {
  const { url, href, islandPage, route } = page
  const { foreign } = mode
  const { nonce, scriptHashes } = started
  const { dev, renderBase, adapterName, adapter, islandDirectives, checkPayloadSecrets, checkSecrets } = pageContext
  if (foreign || islandPage) {
    if (islandPage && !adapter.renderComponent)
      throw new DiagnosticError(HAMUR_E2106, { adapter: adapterName ?? "app's", needs: "island pages" })
    beginIslandPage(app, {
      file: islandPage?.file ?? "",
      library: adapterName ?? "",
      render: adapter.renderComponent?.bind(adapter) ?? noRender,
      context: {
        app,
        url,
        route: islandRoute(route),
        baseURL: renderBase,
        href,
        ...(nonce ? { nonce } : {}),
        ...(scriptHashes ? { scriptHashes } : {}),
      },
      taint: taintCheck(event, dev),
      directives: islandDirectives,
      ...(foreign ? { full: true } : {}),
      ...(checkPayloadSecrets ? { checkText: (text: string) => checkSecrets(event, url, text) } : {}),
    })
  }
}

async function renderAdapter(
  pageContext: PageRenderContext,
  event: HamurEvent,
  renderContext: RenderContext,
  trace: StartedPage["trace"],
) {
  const { route, url, app } = renderContext
  const { redirectResponse, answerable, adapterName, adapter, notFailedByRedirect } = pageContext

  try {
    return trace
      ? await inSpan(
          trace,
          `render ${route.name}`,
          { "hamur.route.name": route.name, ...(adapterName ? { "hamur.adapter": adapterName } : {}) },
          (span) =>
            notFailedByRedirect(span, async () => {
              const rendered = await adapter.render(renderContext)
              span.setAttribute("hamur.render.stream", typeof rendered.body !== "string")
              return rendered
            }),
        )
      : await adapter.render(renderContext)
  } catch (error) {
    if (!isRedirect(error)) throw error
    await app.cookies?.flush?.()
    return redirectResponse(answerable(error, event, url), event.response.headers)
  }
}

async function finishBody(
  pageContext: PageRenderContext,
  event: HamurEvent,
  rule: RouteRule,
  { page, started }: PageView,
  renderContext: RenderContext,
  result: RenderResult,
  request: PageRequest,
  { bare }: RenderMode,
) {
  const { islandPage, building } = page
  const { app, payload } = renderContext

  const { nonce, scriptHashes } = started
  const { dev, log, warnedSsr, report } = pageContext
  const asked = notesOf(event).pageAsk
  const caughtInRender = takeCaughtRenderError(app)
  if (caughtInRender) {
    if (asked) asked.error = { value: caughtInRender.error }
    await reportCaughtRender(pageContext, caughtInRender.error, event, app)
  }
  const fallbacks = takeClientFallbacks(app)
  if (fallbacks.ids.length) payload.clientFallback = fallbacks.ids
  for (const error of fallbacks.errors)
    await report(error, event, "render", {
      masked: { status: event.response.status, message: "rendered on the client" },
    })
  const whole = !renderContext.stream || sentWhole(event, rule, request.cached ?? false)
  if ((whole || building) && typeof result.body !== "string")
    result = { ...result, body: await new Response(result.body).text() }
  if (building && result.deferred) {
    const kept = { ...result }
    delete kept.deferred
    result = kept
  }
  if (whole && typeof result.body === "string" && result.deferred?.length) {
    const { deferred: held, ...rest } = result
    result = { ...rest, body: await inPlace(pageContext, event, app, result.body, held) }
  }
  if (!bare) result = await placePrehydrate(result, app, nonce, scriptHashes)
  if (dev && islandPage && typeof result.body === "string") {
    for (const message of repeatedPartialNames(result.body).map((name) =>
      diagnostic("HAMUR_W2017", repeatedPartialWarning(name)),
    )) {
      if (warnedSsr.has(message)) continue
      warnedSsr.add(message)
      log.hamur.warn(message)
    }
  }
  return result
}

function collectState(
  pageContext: PageRenderContext,
  event: HamurEvent,
  page: LoadedPage,
  app: AppContext,
  { payload, data }: PageData,
) {
  const { url, islandPage } = page
  let islandPlugins: string[] | undefined
  const { dev, manifest, resumes, lateSignedCookie, writeDecisions, maskedValue } = pageContext
  payload.state = app.state.dump()
  if (!resumes) {
    const names = clientDocumentComponents(manifest, renderedDocumentComponents(app))
    if (names.length) payload.documentComponents = names
  }
  const signedCookies = app.cookies?.signedValues?.(lateSignedCookie(url)) ?? {}
  if (Object.keys(signedCookies).length) payload.signedCookies = signedCookies
  writeDecisions(app, event)
  if (Object.keys(app.modulePayload).length) payload.modules = app.modulePayload
  const once = onceKeys(app)
  if (once.length) payload.once = once
  const hydration = dumpHydration(app)
  if (hydration) payload.hydration = hydration
  const asyncData = app.asyncData.dump()
  for (const [key, entry] of Object.entries(asyncData))
    if ("error" in entry) asyncData[key] = { error: maskedValue(entry.error) }
  if (Object.keys(asyncData).length) data.$async = asyncData
  if (app.asyncData.hasDeferred()) data.$deferred = true
  const rendered = islandPage && manifest.islands ? islandPageRender(app) : undefined
  if (rendered && manifest.islands) islandPlugins = islandPluginsOf(manifest.islands, rendered)
  // `hamur dev` has no island plugin table: an island page runs each plugin the server ran, with all module data.
  else if (islandPage && dev) islandPlugins = pluginsRan(app).flatMap(({ file }) => (file === undefined ? [] : [file]))
  return islandPlugins
}

async function settlePage(
  pageContext: PageRenderContext,
  event: HamurEvent,
  page: LoadedPage,
  app: AppContext,
  data: PageData,
  result: RenderResult,
  mode: RenderMode,
  formPost: FormPost | undefined,
) {
  const { url, href, route } = page
  const { restorable } = mode
  const { dev, log, redirectResponse, ignoredWrite } = pageContext
  try {
    await app.cookies?.flush?.()
    const shellRedirect = app.asyncData.redirected() !== undefined
    sealResponse(app, ignoredWrite(url))
    if (formPost && restorable && typeof result.body === "string")
      result = {
        ...result,
        body: restoreFormValues(result.body, restorable, {
          url: new URL(href(route.fullPath), url),
          fn: formPost.called,
        }),
      }
    await app.hooks.callHook("page:finish", route)
    await app.asyncData.settled()
    const redirected = app.asyncData.redirected()
    if (redirected) {
      if (typeof result.body === "string" || shellRedirect || isPrerender(inputOf(event))) {
        if (typeof result.body !== "string") void result.body.cancel().catch(() => {})
        return redirectResponse(redirected, event.response.headers)
      }
      if (dev) log.hamur.warn(diagnostic(HAMUR_W2018, { to: JSON.stringify(redirected.to), path: url.pathname }))
    }
    const islandPlugins = collectState(pageContext, event, page, app, data)
    const { payload } = data
    await app.hooks.callHook("app:rendered", {
      ...(typeof result.body === "string" ? { html: result.body } : {}),
      payload,
      route,
      ...(islandPlugins ? { islandPlugins } : {}),
    })
    return { result, islandPlugins }
  } catch (error) {
    if (typeof result.body !== "string") void result.body.cancel(error).catch(() => {})
    throw error
  }
}

export type RenderedPage = Exclude<Awaited<ReturnType<typeof renderPage>>, Response>

async function renderPage(
  pageContext: PageRenderContext,
  event: HamurEvent,
  rule: RouteRule,
  view: PageView,
  data: PageData,
  request: PageRequest,
) {
  const { renderBase } = pageContext

  const { page, started, reads, errors } = view
  const { payload } = data
  const mode = await renderMode(pageContext, event, rule, view, request)
  const { app, requestHead, nonce, scriptHashes, trace } = started
  const { route, url, href } = page
  if (!app || !page.serverRendered) {
    const result: RenderResult = { body: "" }
    return { mode, result, renderedTree: undefined, islandPlugins: undefined, unsettled: undefined }
  }
  const tree = await pageTree(pageContext, page, errors, payload, mode)
  await app.hooks.callHook("page:data", { route, data: reads.readData })
  await app.hooks.callHook("page:start", route)
  const renderContext = {
    url,
    route,
    tree,
    payload,
    head: requestHead,
    app,
    stream: mode.streaming,
    baseURL: renderBase,
    href,
    ...(nonce ? { nonce } : {}),
    ...(scriptHashes ? { scriptHashes } : {}),
  }

  startIslands(pageContext, event, page, started, mode, app)
  const start = pageContext.serverTiming ? performance.now() : 0
  const rendered = await renderAdapter(pageContext, event, renderContext, trace)
  if (rendered instanceof Response) return rendered
  const unsettled = reads.deferred?.unsettled()
  const body = await finishBody(pageContext, event, rule, view, renderContext, rendered, request, mode)
  if (pageContext.serverTiming) addServerTiming(event, "render", performance.now() - start)
  const settled = await settlePage(pageContext, event, page, app, data, body, mode, request.formPost)
  if (settled instanceof Response) return settled
  return { ...settled, mode, unsettled, renderedTree: pageContext.dev ? tree : undefined }
}

async function streamPage(
  pageContext: PageRenderContext,
  event: HamurEvent,
  started: StartedPage,
  reads: PageReads,
  rendered: RenderedPage,
  document: PageOutput,
) {
  const { nonce, app } = started
  const { deferred } = reads
  const { result } = rendered
  const held = result.deferred
  const { parts, pending, options } = document
  const { streamTimeout, maskRendered } = pageContext
  const swaps = held?.length
    ? settleWithin(
        held.map((part) => part.value),
        { timeout: streamTimeout, mask: maskRendered(event), signal: inputOf(event).signal },
      )
    : undefined
  const halted = new AbortController()
  const stop = () => {
    deferred?.stop()
    swaps?.stop()
    halted.abort()
  }
  try {
    const sources = [
      ...(deferred && pending?.length ? [resolveScripts(pageContext, event, app, nonce, deferred, pending)] : []),
      ...(swaps && held
        ? [
            swapScripts(
              pageContext,
              event,
              app,
              held,
              swaps,
              nonce,
              AbortSignal.any([inputOf(event).signal, halted.signal]),
            ),
          ]
        : []),
    ]

    const [single] = sources
    const scripts = sources.length === 1 ? single : inSettleOrder(sources)
    return await respond(pageContext.documentContext, result, parts, { ...options, scripts, stop })
  } catch (error) {
    stop()
    throw error
  }
}

/** The resolve script of each of `pending` as its value settles; a value the serializer refuses is sent as its masked error. */
export function resolveScripts(
  context: PageRenderContext,
  event: HamurEvent,
  app: AppContext | undefined,
  nonce: string | undefined,
  deferred: DeferredValues,
  pending: number[],
): () => Promise<string | undefined> {
  const { dev, appId, maskRendered } = context
  const next = deferred.settling(pending)
  const types = app && payloadTypesOf(app)
  const taint = taintCheck(event, dev)
  return async () => {
    const id = await next()
    if (id === undefined) return undefined
    const settled = settledOf(deferred.promises[id]!)!
    const root = deferred.roots[id]!
    try {
      return resolveScript(
        id,
        settled.status === "fulfilled" ? 0 : 1,
        stringify(settled.status === "fulfilled" ? settled.value : settled.reason, root, undefined, types, taint),
        nonce,
        appId,
      )
    } catch (error) {
      return resolveScript(id, 1, stringify(maskRendered(event)(error), root, undefined, types), nonce, appId)
    }
  }
}

/** The template and swap script of each deferred part as its value settles; a part whose render throws keeps its fallback. */
function swapScripts(
  context: PageRenderContext,
  event: HamurEvent,
  app: AppContext | undefined,
  held: NonNullable<RenderResult["deferred"]>,
  swaps: SettlingValues,
  nonce: string | undefined,
  signal: AbortSignal,
): () => Promise<string | undefined> {
  const { appId } = context
  const next = swaps.settling(held.map((_, index) => index))
  let defined = false
  return async () => {
    for (let index = await next(); index !== undefined; index = await next()) {
      const html = await renderPart(context, event, app, held[index]!, swaps.promises[index]!, signal)
      if (html === undefined) continue
      const script = swapScript(
        held[index]!.id,
        app ? placePrehydrateHtml(html, app, nonce) : html,
        nonce,
        !defined,
        appId,
      )
      defined = true
      return script
    }
    return undefined
  }
}

/** A deferred part's HTML for its settled value, rendered again while the files of its documents load, each wait within `app.streamTimeout`; a throw is masked (and logged) and gives `undefined`, as an abort of `signal` does. */
async function renderPart(
  context: PageRenderContext,
  event: HamurEvent,
  app: AppContext | undefined,
  part: NonNullable<RenderResult["deferred"]>[number],
  promise: Promise<unknown>,
  signal: AbortSignal,
): Promise<string | undefined> {
  const { maskRendered, streamTimeout } = context
  const settled = settledOf(promise)!
  try {
    for (;;) {
      const html = renderDeferred(app, () =>
        part.render(settled.status === "fulfilled" ? { value: settled.value } : { error: settled.reason }),
      )
      const loading = app && documentsSettled(app)
      if (!loading) return html
      // The next render throws the error of a file that failed, so this wait rejects for its timeout alone.
      const wait = settleWithin([loading.catch(() => {})], {
        timeout: streamTimeout,
        mask: maskRendered(event),
        signal,
      })
      await wait.all()
      wait.stop()
      if (signal.aborted) return undefined
      await wait.promises[0]
    }
  } catch (error) {
    maskRendered(event)(error)
    return undefined
  }
}

/** The parts of an answer sent whole, each value awaited within `app.streamTimeout` and rendered in place of its placeholder. */
async function inPlace(
  context: PageRenderContext,
  event: HamurEvent,
  app: AppContext | undefined,
  body: string,
  held: NonNullable<RenderResult["deferred"]>,
): Promise<string> {
  const { streamTimeout, maskRendered, appId } = context
  const waits = settleWithin(
    held.map((part) => part.value),
    { timeout: streamTimeout, mask: maskRendered(event), signal: inputOf(event).signal },
  )
  try {
    await waits.all()
  } finally {
    waits.stop()
  }
  const { signal } = inputOf(event)
  signal.throwIfAborted()
  let html = body
  for (const [index, part] of held.entries()) {
    const value = await renderPart(context, event, app, part, waits.promises[index]!, signal)
    signal.throwIfAborted()
    if (value !== undefined) html = replaceDeferred(html, part.id, value, appId)
  }
  return html
}

/** The answers sent whole although the adapter streams: the adapter renders as it would stream and the core reads it to the end, so the document is the streamed one. */
function sentWhole(event: HamurEvent, rule: RouteRule, cached: boolean): boolean {
  return (
    cached ||
    notesOf(event).pageAsk !== undefined ||
    inputOf(event).method === "HEAD" ||
    event.context.htmlLimitedBot === true ||
    rule.prerender === true ||
    isPrerender(inputOf(event)) ||
    cachesAnswers(rule)
  )
}

/** The template `meta.document` names, none without the key; an unknown name answers 500 as an unknown layout does. */
function documentTemplateOf(context: PageRenderContext, name: unknown): DocumentTemplate | undefined {
  const { documentTemplates } = context
  if (name === undefined) return undefined
  const template = typeof name === "string" ? documentTemplates.get(name) : undefined
  if (!template) throw createError({ status: 500, message: `Unknown document "${String(name)}"` })
  return template
}
