import { takeCaughtRenderError, takeClientFallbacks } from "../../adapter/boundary.ts"
import type { AdapterServerEntry, Payload, RenderContext, RenderResult, ResolvedRoute } from "../../adapter/types.ts"
import type { AppContext } from "../../app/app.ts"
import { createError, type HamurError } from "../../app/error.ts"
import { withoutFormKey } from "../../app/form.ts"
import type { Head } from "../../app/head.ts"
import { beginIslandPage } from "../../app/island.ts"
import { type KeepAliveOption, markKeepAlive } from "../../app/keepalive-key.ts"
import { abortedError, type MiddlewareRecord, runMiddleware } from "../../app/middleware.ts"
import { repeatedPartialNames, repeatedPartialWarning } from "../../app/partial.ts"
import { type HamurRedirect, isRedirect, isRewrite } from "../../app/redirect.ts"
import { sealResponse } from "../../app/response.ts"
import { createRouteContextValues } from "../../app/route-context.ts"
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
import type { Manifest } from "../../build/context.ts"
import type { RouteRule } from "../../config/types.ts"
import type { Logger } from "../../log/logger.ts"
import { refuseReadPage } from "../../server/cache.ts"
import { requestNonce } from "../../server/csp.ts"
import { preloadLinks, sendEarlyHints } from "../../server/early-hints.ts"
import type { ErrorPhase } from "../../server/error-context.ts"
import { inputOf, eventStage, type HamurEvent } from "../../server/event.ts"
import { wireStatusText } from "../../server/handler.ts"
import { taintCheck } from "../../server/taint.ts"
import type { ServerMetrics } from "../../server/telemetry/metrics.ts"
import { addServerTiming } from "../../server/telemetry/server-timing.ts"
import { inSpan, type TraceState } from "../../server/telemetry/trace.ts"
import type { CrossOrigin } from "../../shared/csp.ts"
import { diagnostic, DiagnosticError } from "../../shared/diagnostic-link.ts"
import { HAMUR_E2106 } from "../../shared/diagnostics/server/HAMUR_E2106.ts"
import { HAMUR_W2016 } from "../../shared/diagnostics/server/HAMUR_W2016.ts"
import { HAMUR_W2018 } from "../../shared/diagnostics/server/HAMUR_W2018.ts"
import type { DocumentTemplate } from "../../shared/document-template.ts"
import { FILE_ONLY } from "../../shared/file-only.ts"
import type { createPayloadSecretCheck } from "../../shared/payload-secrets.ts"
import {
  isFullPayload,
  isFullRender,
  isPrerender,
  markMiddlewareRedirect,
  shellBuildOf,
} from "../../shared/prerender.ts"
import { cachesAnswers, ruleNoindex } from "../../shared/route-rules.ts"
import type { SiteConfig } from "../../shared/site.ts"
import { stripBase } from "../../shared/url.ts"
import { restoreFormValues } from "../form-restore.ts"
import { placePrehydrate } from "../prehydrate.ts"
import { limitSettled } from "../shells.ts"
import { knownShell, chainSsr, type ChainSsr, type SsrMode } from "../ssr-mode.ts"
import { routeAssets, islandRoute } from "./assets.ts"
import type { DocumentContext } from "./document.ts"
import { type PageReporting, type PageFailures, reportCaughtRender, pageErrorHooks } from "./errors.ts"
import { notesOf } from "./notes.ts"
import { documentMode, type PageDocumentServices, respond, pageDocument, buildShell } from "./page-document.ts"
import { pagePayload, writePayloadState, type PageData, type PayloadFields, type PayloadState } from "./page-payload.ts"
import { streamPage, inPlace, type PageStream } from "./page-stream.ts"
import { type PageReadServices, readPage, type PageReads } from "./reads.ts"
import { type ShellContext, type shellStep, storedShell } from "./shell.ts"
import { fileOnlyAnswer, type PageFiles } from "./static.ts"
import { sampledTrace, notFailedByRedirect } from "./tracing.ts"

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
  { layouts, appRoot }: PageLayers,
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

export interface PageWarnings {
  dev: boolean
  log: { hamur: Pick<Logger, "warn"> }
  warnedSsr: Set<string>
}

export interface PageLayers {
  layouts: LayoutMap
  appRoot: AppRootLoader | undefined
}

export interface PageModules extends PageWarnings, PageFiles {
  matchRoute: (url: URL) => TableMatch
  findRoute: (url: URL) => TableMatch | undefined
  loadPage(chain: LazyRoute[]): Promise<PageModule[]>
  rootNotFound: NotFoundLoader | undefined
  notFoundHydrate: "full" | "islands" | undefined
  fixedSource: FixedSource | undefined
  notFoundTable: ReturnType<typeof createNotFoundTable>
  hrefOf: (event: HamurEvent) => RenderContext["href"]
  ssr: SsrMode
  scripts: boolean
  readonly metrics: ServerMetrics | undefined
  warnedSlots: Set<string>
  normalizeError: (raw: unknown) => HamurError
  rewriteOf: (event: HamurEvent) => { from: string; to: string } | undefined
  noPage: () => HamurError
}

export interface PageMiddleware {
  at: (event: HamurEvent, phase: ErrorPhase) => void
  answerable: (redirect: HamurRedirect, event: HamurEvent, url: URL) => HamurRedirect
  redirectResponse: (redirect: { to: string; status: number }, headers: Headers) => Response
  setupApp: (event: HamurEvent, head?: Head) => Promise<AppContext>
  tracedMiddleware: (trace: TraceState | undefined) => MiddlewareRecord[]
}

export interface PageStart extends PageMiddleware {
  shellContext: (ShellContext & { step: typeof shellStep }) | undefined
  createRequestHead: (
    site: SiteConfig | undefined,
    nonce?: string,
    error?: HamurError,
    url?: URL,
    noindex?: boolean,
  ) => Head
  siteOf: (event: HamurEvent) => SiteConfig | undefined
  layouts: LayoutMap
  documentTemplates: Map<string, DocumentTemplate>
  server: { earlyHints?: boolean }
  manifest: Manifest
  crossOrigin: CrossOrigin | false
  streamTimeout: number
  documentContext: DocumentContext
}

export interface PageAdapter {
  adapter: AdapterServerEntry
  adapterName: string | undefined
  answerable: (redirect: HamurRedirect, event: HamurEvent, url: URL) => HamurRedirect
  redirectResponse: (redirect: { to: string; status: number }, headers: Headers) => Response
}

export interface IslandRenderer {
  dev: boolean
  renderBase: string
  adapter: AdapterServerEntry
  adapterName: string | undefined
  islandDirectives: readonly string[]
  checkPayloadSecrets: ReturnType<typeof createPayloadSecretCheck> | undefined
  checkSecrets: (event: HamurEvent, url: URL, text: string) => void
}

export interface TreeSettings extends PageWarnings, PageLayers {
  keepalive: KeepAliveOption | undefined
}

export interface StreamSettings {
  manifest: Manifest
  scripts: boolean
  stream: boolean
}

export interface PageFinish extends PageWarnings, PayloadState {
  ignoredWrite: (url: URL) => (message: string) => void
  redirectResponse: (redirect: { to: string; status: number }, headers: Headers) => Response
}

export interface BodyServices extends PageWarnings, PageStream, PageReporting {}

export interface PageRenderer
  extends TreeSettings, StreamSettings, PageAdapter, IslandRenderer, PageFinish, BodyServices {
  readonly serverTiming: boolean
}

export interface PageServices
  extends PageModules, PageStart, PageReadServices, PageFailures, PayloadFields, PageRenderer, PageDocumentServices {}

/** What answers a URL no page matches; a marked request (the static 404 page) gets the root not-found component. */
function notFoundMatch(context: PageModules, url: URL, marked: boolean): NotFoundMatch | undefined {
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
  pageContext: PageServices,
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
    const document = await pageDocument(pageContext, event, rule, view, {
      data,
      rendered,
      cached: request.cached ?? false,
    })
    if (page.building) return await buildShell(pageContext, view, rendered, document, page.building)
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
  pageContext: PageModules,
  event: HamurEvent,
  rule: RouteRule,
  { page: matched, formPost, marked = false, lostOnly = false }: PageRequest,
) {
  const url = withoutFormKey(new URL(inputOf(event).url))
  const href = pageContext.hrefOf(event)
  function matchRequest() {
    if (matched && matched.path === stripBase(url.pathname, pageContext.baseURL)) return matched
    if (marked || lostOnly) return undefined
    if (formPost) return pageContext.matchRoute(url)
    return pageContext.findRoute(url)
  }
  const matchedPage = matchRequest()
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
  shellContext: PageStart["shellContext"],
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
  pageContext: PageStart,
  event: HamurEvent,
  rule: RouteRule,
  page: LoadedPage,
  { cached = false, formPost }: PageRequest,
) {
  const { url, match, route, building } = page
  const { chain } = match
  const meta = route.meta

  const stored = storedPage(pageContext.shellContext, event, page, rule, { cached, formPost })
  const mode = documentMode(pageContext.documentContext, event, cached)
  const nonce = requestNonce(event)
  const scriptHashes: string[] | undefined = mode === "hash" ? [] : undefined
  const requestHead = pageContext.createRequestHead(pageContext.siteOf(event), nonce, undefined, url, ruleNoindex(rule))
  if (page.leaf?.files) requestHead.push(page.leaf.files, { layer: "files" })
  for (const input of metaHeads(route)) requestHead.push(input, { layer: "route" })

  const before = await pageMiddleware(pageContext, event, page, requestHead)
  if (before instanceof Response) return before
  const { trace, app, metaLayout } = before
  const layout = layoutName(meta, pageContext.layouts)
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
      ? preloadLinks(
          routeAssets(pageContext.manifest, chain, { layout, slots: slotEntryNames(match) }),
          pageContext.crossOrigin,
          pageContext.manifest.inline,
        )
      : []
  if (hints.length) sendEarlyHints(event, hints)
  return { requestHead, nonce, mode, scriptHashes, trace, app, metaLayout, layout, template, hints }
}

async function pageMiddleware(pageContext: PageMiddleware, event: HamurEvent, page: LoadedPage, requestHead: Head) {
  const { url, route } = page
  const meta = route.meta
  pageContext.at(event, "middleware")
  const trace = sampledTrace(event)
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
  pageContext: PageFailures,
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

async function prepareStreaming(
  pageContext: StreamSettings,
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

type RenderMode = Awaited<ReturnType<typeof prepareStreaming>>

async function pageTree(
  pageContext: TreeSettings,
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
  pageContext: IslandRenderer,
  event: HamurEvent,
  { page, started }: PageView,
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
  pageContext: PageAdapter,
  event: HamurEvent,
  renderContext: RenderContext,
  trace: StartedPage["trace"],
) {
  const { route, url, app } = renderContext
  const { redirectResponse, answerable, adapterName, adapter } = pageContext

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
  pageContext: BodyServices,
  event: HamurEvent,
  rule: RouteRule,
  { page, started }: PageView,
  {
    renderContext,
    result,
    request,
  }: {
    renderContext: RenderContext
    result: RenderResult
    request: PageRequest
  },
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

async function finishPageAndWritePayload(
  pageContext: PageFinish,
  event: HamurEvent,
  {
    page,
    app,
    data,
    result,
    mode,
    formPost,
  }: {
    page: LoadedPage
    app: AppContext
    data: PageData
    result: RenderResult
    mode: RenderMode
    formPost: FormPost | undefined
  },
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
    const islandPlugins = writePayloadState(pageContext, event, page, app, data)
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
  pageContext: PageRenderer,
  event: HamurEvent,
  rule: RouteRule,
  view: PageView,
  data: PageData,
  request: PageRequest,
) {
  const { renderBase } = pageContext

  const { page, started, reads, errors } = view
  const { payload } = data
  const mode = await prepareStreaming(pageContext, event, rule, view, request)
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

  startIslands(pageContext, event, view, mode, app)
  const start = pageContext.serverTiming ? performance.now() : 0
  const rendered = await renderAdapter(pageContext, event, renderContext, trace)
  if (rendered instanceof Response) return rendered
  const unsettled = reads.deferred?.unsettled()
  const body = await finishBody(pageContext, event, rule, view, { renderContext, result: rendered, request }, mode)
  if (pageContext.serverTiming) addServerTiming(event, "render", performance.now() - start)
  const settled = await finishPageAndWritePayload(pageContext, event, {
    page,
    app,
    data,
    result: body,
    mode,
    formPost: request.formPost,
  })
  if (settled instanceof Response) return settled
  return { ...settled, mode, unsettled, renderedTree: pageContext.dev ? tree : undefined }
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
function documentTemplateOf(
  context: Pick<PageStart, "documentTemplates">,
  name: unknown,
): DocumentTemplate | undefined {
  const { documentTemplates } = context
  if (name === undefined) return undefined
  const template = typeof name === "string" ? documentTemplates.get(name) : undefined
  if (!template) throw createError({ status: 500, message: `Unknown document "${String(name)}"` })
  return template
}
