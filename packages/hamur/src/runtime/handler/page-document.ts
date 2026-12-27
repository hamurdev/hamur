import { takeLateRenderErrors } from "../../adapter/boundary.ts"
import { missingOutlets } from "../../adapter/outlet.ts"
import type { ResolvedRoute, RenderResult } from "../../adapter/types.ts"
import type { AppContext } from "../../app/app.ts"
import { inlineScriptsOf, inlineStylesOf, scriptDigestsOf, type HeadRender } from "../../app/head.ts"
import { ISLAND_ELEMENTS_RULE } from "../../app/island.ts"
import { serverIslandHoles } from "../../app/server-island.ts"
import type { RouteRule } from "../../config/types.ts"
import { hasHook, hookEach } from "../../hooks/index.ts"
import type { Logger } from "../../log/logger.ts"
import { calledNoStore } from "../../server/cache.ts"
import { createNonce, requestNonce } from "../../server/csp.ts"
import { appendLinks } from "../../server/early-hints.ts"
import { inputOf, type HamurEvent } from "../../server/event.ts"
import { drainIfReady, holdBody, markReadyBody } from "../../server/handler.ts"
import { taintCheck } from "../../server/taint.ts"
import { type TraceState, markStreamBody } from "../../server/telemetry/trace.ts"
import { formatTraceparent } from "../../server/telemetry/traceparent.ts"
import { cspHash } from "../../shared/csp.ts"
import { rememberWarning } from "../../shared/dev-warnings.ts"
import { diagnostic } from "../../shared/diagnostic-link.ts"
import { HAMUR_W1238 } from "../../shared/diagnostics/build/HAMUR_W1238.ts"
import { HAMUR_W2022 } from "../../shared/diagnostics/server/HAMUR_W2022.ts"
import type { DocumentTemplate } from "../../shared/document-template.ts"
import { isPrerender, markNonce } from "../../shared/prerender.ts"
import { renderKeys } from "../../shared/render-keys.ts"
import type { DeferredWrite } from "../../shared/serialize.ts"
import { CDN_CACHE_HEADERS, type ShellHole } from "../../shared/shells.ts"
import { withCspMeta, cspMetaTag, cspPolicy, hasUnrecordedScript } from "../csp.ts"
import {
  envScript,
  modulePreloadScript,
  lateModules,
  moduleEntries,
  modulesScript,
  payloadScript,
  speculationRulesTag,
  documentClose,
  documentEnd,
  documentStart,
  importMapTag,
  nonceMeta,
  type RenderHtmlParts,
  startTriggerScript,
  withImportMap,
  type RootElement,
  type SpeculationKind,
  type HeldTapsTexts,
  type TeleportElement,
} from "../document.ts"
import { scrollRestoreHash, scrollRestoreScript, scrollRestoreText } from "../scroll-restore.ts"
import {
  type AssetSettings,
  islandModules,
  islandPayloadKeys,
  islandRoute,
  routeAssetTags,
  pageAssets,
  type PageAssets,
  registrationOf,
  type PolicySources,
} from "./assets.ts"
import { relay, NOINDEX_VALUE, type DocumentContext } from "./document.ts"
import { type PageReporting, reportCaughtRender } from "./errors.ts"
import { requestState } from "./request-state.ts"
import type { PageData } from "./page-payload.ts"
import type { LoadedPage, RenderedPage, PageView } from "./render.ts"
import { ruleHeaders } from "./response.ts"
import type { DocumentPolicy } from "./standalone.ts"

const HTML_TYPE = "text/html; charset=utf-8"

const NOINDEX_META = `<meta name="robots" content="${NOINDEX_VALUE}">`
const ROBOTS_META = /^<meta\s(?=[^>]*\bname="robots")/i

const encoder = /* @__PURE__ */ new TextEncoder()

function joined(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(parts.reduce((total, part) => total + part.byteLength, 0))
  let offset = 0
  for (const part of parts) {
    bytes.set(part, offset)
    offset += part.byteLength
  }
  return bytes
}

function oneChunk(text: string): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      if (text) controller.enqueue(encoder.encode(text))
      controller.close()
    },
  })
}

/** The head with the `csp-nonce` meta, the import map, the early importer and the speculation rules after its leading charset and viewport metas. */
export function documentTags(
  context: DocumentContext,
  event: HamurEvent,
  head: string[],
  nonce: string | undefined,
  bare = !context.scripts,
  ...more: string[]
): string[] {
  const { siteOf, importMap, importMapSource, earlyText, earlyTag } = context
  const tags =
    siteOf(event)?.indexable === false ? [...head.filter((tag) => !ROBOTS_META.test(tag)), NOINDEX_META] : head
  if (bare) return withImportMap(tags, ...more)
  return nonce
    ? withImportMap(
        tags,
        nonceMeta(nonce),
        importMapTag(importMapSource, nonce),
        earlyText ? startTriggerScript(earlyText, nonce) : "",
        ...more,
      )
    : withImportMap(tags, importMap, earlyTag, ...more)
}

/** How a document's inline scripts are allowed under `server.csp`; a nonce the app set wins, and `nonce` makes one when there is none. */
export function documentMode(
  context: Pick<DocumentContext, "csp">,
  event: HamurEvent,
  cached: boolean,
): "nonce" | "hash" | undefined {
  const { csp } = context
  if (!csp) return undefined
  if (requestNonce(event)) return "nonce"
  const mode = csp.mode === "auto" ? (cached || isPrerender(inputOf(event)) ? "hash" : "nonce") : csp.mode
  if (mode === "nonce") event.context.nonce = createNonce()
  return mode
}

let islandStyleHash: string | undefined

function styleHash(text: string): Promise<string> {
  if (text !== ISLAND_ELEMENTS_RULE) return cspHash(text)
  if (islandStyleHash) return Promise.resolve(islandStyleHash)
  return cspHash(text).then((hash) => (islandStyleHash = hash))
}

/**
 * A hash document lists the import map, the `useHead` scripts and the adapter's, each recorded where it is written; a
 * prerendered one carries a `<meta>`. With `build.sri` the digests of the entry and its `modulepreload` links join them.
 */
export async function documentPolicy(
  context: DocumentContext,
  event: HamurEvent,

  {
    mode,
    nonce,
    head,
    adapterHashes,
    bare,
    path,
    assets,
    registration,
    foreign,
  }: {
    mode: "nonce" | "hash" | undefined
    nonce: string | undefined
    head: HeadRender
    adapterHashes: readonly string[]
    bare: boolean
    path: string
    assets: PolicySources
    registration: ReturnType<typeof registrationOf>
    foreign?: string | undefined
  },
): Promise<DocumentPolicy | undefined> {
  const { dev, csp, cspHeader, manifest, importMapSource, earlyText, devScripts } = context
  if (!mode || !csp || !cspHeader) return
  if (mode === "nonce") return { header: [cspHeader, cspPolicy(csp, { nonce })], path }
  const files = bare ? [] : [assets.entry, ...assets.js]
  if (!bare && foreign) files.push(foreign)
  const integrity: string[] = []
  for (const file of [...files, ...(registration?.files ?? [])]) {
    const digest = manifest.integrity?.[file]
    if (digest) integrity.push("'" + digest + "'")
  }
  for (const digest of scriptDigestsOf(head)) integrity.push(digest)
  const hashes: string[] = []
  if (importMapSource && !bare) hashes.push(await (context.importMapHash ??= cspHash(importMapSource)))
  if (registration?.importMapSource && bare)
    hashes.push(await (context.registrationHash ??= cspHash(registration.importMapSource)))
  if (earlyText && !bare) hashes.push(await (context.earlyHash ??= cspHash(earlyText)))
  const inline = inlineScriptsOf(head)
  for (const text of inline) hashes.push(await cspHash(text))
  for (const hash of adapterHashes) hashes.push(hash)
  const styles = inlineStylesOf(head)
  const styleHashes = styles.length ? await Promise.all([...new Set(styles)].map(styleHash)) : []
  if (isPrerender(inputOf(event)))
    return csp.reportOnly
      ? { path }
      : { meta: cspMetaTag(cspPolicy(csp, { hashes, styleHashes, integrity }, true)), path }
  const recorded = dev
    ? new Set([...hashes, ...(await (context.devScriptHashes ??= Promise.all(devScripts.map(cspHash))))])
    : undefined
  const policy = cspPolicy(csp, { hashes, styleHashes, integrity })
  return {
    header: [cspHeader, policy],
    ...(recorded ? { recorded } : {}),
    path,
  }
}

/** `hamur dev`: one warning per recently seen path for an inline script of a hash document that Hamur and the adapter did not write. */
async function warnUnrecorded(
  context: Pick<DocumentContext, "log" | "scannedPaths">,
  html: string,
  policy: DocumentPolicy,
): Promise<void> {
  const { scannedPaths, log } = context
  if (!policy.recorded || scannedPaths.has(policy.path)) return
  if (!(await hasUnrecordedScript(html, policy.recorded))) return
  if (!rememberWarning(scannedPaths, policy.path)) return
  log.hamur.warn(diagnostic(HAMUR_W2022, { path: policy.path }))
}

/** `transform`: the `render:stream` hooks; a document sent whole is read through them to its end. `preloads`: the entry of `parts.bodyAppend` that a body sent in parts has after its first part instead, and what it is there. */

interface DocumentOptions {
  status: number
  headers: Headers
  statusText?: string | undefined
  tail?: () => string
  policy?: DocumentPolicy | undefined
  template?: DocumentTemplate | undefined
  scripts?: (() => Promise<string | undefined>) | undefined
  stop?: () => void
  transform?: ((stream: ReadableStream<Uint8Array>) => Promise<ReadableStream<Uint8Array>>) | undefined
  preloads?: { tags: string; script: () => string } | undefined
}

export async function respond(
  context: DocumentContext,
  result: RenderResult,
  parts: RenderHtmlParts,
  options: DocumentOptions,
): Promise<Response> {
  const { status, statusText: text, tail, policy, template, scripts, transform } = options
  const { rootId, root, teleport, reportingHeader } = context
  const headers = new Headers(options.headers)
  headers.set("content-type", HTML_TYPE)
  if (parts.nonce) headers.set("cache-control", "no-store")
  if (policy?.header && !headers.has("content-security-policy") && !headers.has(policy.header[0])) {
    headers.set(policy.header[0], policy.header[1])
    for (const [name, value] of reportingHeader) headers.set(name, value)
  }
  const start = documentStart(parts, rootId, root, template)
  const end = (close = true) => {
    const late = tail?.()
    return documentEnd(parts, result.teleports, teleport, root, template, close, late)
  }
  const mark = (response: Response) => (parts.nonce ? markNonce(response) : response)
  const init = { status, ...(text ? { statusText: text } : {}), headers }
  if (typeof result.body === "string" && !scripts) {
    const html = `${start}${parts.body}${end()}`
    if (policy?.recorded) await warnUnrecorded(context, html, policy)
    const sent = transform ? await new Response(await transform(oneChunk(html))).text() : html
    return mark(holdBody(markReadyBody(new Response(sent, init)), sent))
  }
  let body = typeof result.body === "string" ? oneChunk(parts.body) : result.body
  if (typeof result.body !== "string" && !scripts && !transform && typeof setImmediate === "function") {
    const drained = await drainIfReady(result.body)
    if ("stream" in drained) body = drained.stream
    else {
      const html = joined([encoder.encode(start), ...drained.chunks, encoder.encode(end())])
      if (policy?.recorded) await warnUnrecorded(context, new TextDecoder().decode(html), policy)
      return mark(holdBody(markReadyBody(new Response(html, init)), html))
    }
  }

  return streamedDocument(context, parts, body, { start, end, init, mark }, options)
}

function streamedDocument(
  { answerSources }: DocumentContext,
  parts: RenderHtmlParts,
  body: ReadableStream<Uint8Array>,
  {
    start,
    end,
    init,
    mark,
  }: { start: string; end(close?: boolean): string; init: ResponseInit; mark(response: Response): Response },
  { scripts, stop, transform, preloads, template }: DocumentOptions,
) {
  const source: { cancel?: (reason: unknown) => void } = {}

  const answer = async (stream: ReadableStream<Uint8Array>) => {
    let piped = stream
    if (transform) {
      try {
        piped = await transform(stream)
      } catch (error) {
        source.cancel?.(error)
        stop?.()
        throw error
      }
    }
    const response = markStreamBody(mark(new Response(piped, init)))
    if (source.cancel) answerSources.set(response, source.cancel)
    return response
  }
  const shell = preloads?.tags
    ? () => {
        const at = parts.bodyAppend.indexOf(preloads.tags)
        if (at < 0) return ""
        parts.bodyAppend.splice(at, 1)
        return preloads.script()
      }
    : undefined
  if (!scripts) return answer(relay(body, { start, end, handle: source, shell }))
  let closed = false
  const rest = async () => {
    if (closed) return undefined
    const script = await scripts()
    if (script !== undefined) return script
    closed = true
    return documentClose(template)
  }
  return answer(relay(body, { start, end: () => end(false), done: stop, rest, handle: source, shell }))
}

const traceMeta = (trace: TraceState) =>
  trace.traceId && trace.span
    ? `<meta name="traceparent" content="${formatTraceparent(trace.traceId, trace.span.spanId, true)}">`
    : ""

type PageScripts = Awaited<ReturnType<typeof pageScripts>>

async function pageScripts(
  pageContext: PageScriptsContext,
  event: HamurEvent,
  rule: RouteRule,
  { page, started }: PageView,
  rendered: RenderedPage,
  assets: PageAssets,
) {
  const { url, islandPage, serverRendered } = page
  const { nonce, mode, scriptHashes } = started
  const { documentHead, shipped, unscripted, triggered, foreignAssets, selected } = assets
  const { bare } = rendered.mode
  const { appId, speculation, speculationHashes, documentContext, rootId } = pageContext
  const kind = unscripted ? "bare" : islandPage ? "islands" : "client"
  const rulesText = speculation && rule.speculation !== false ? speculation[kind] : ""
  if (rulesText && scriptHashes) scriptHashes.push(await (speculationHashes[kind] ??= cspHash(rulesText)))
  if (triggered && scriptHashes) scriptHashes.push(await (pageContext.triggerHash ??= cspHash(triggered)))
  // A page that starts on an event has no navigator to keep the position while it is read, so the browser restores it.
  const restoreText =
    serverRendered && !unscripted && islandPage === undefined && !triggered ? scrollRestoreText(rootId, appId) : ""
  if (restoreText && scriptHashes) scriptHashes.push(await scrollRestoreHash(restoreText))
  const tapsText =
    unscripted || triggered || !(serverRendered || islandPage)
      ? undefined
      : pageContext.heldTaps?.[islandPage ? "islands" : "page"]
  if (tapsText && scriptHashes) scriptHashes.push(await scrollRestoreHash(tapsText))
  const sources = islandPage ? (shipped ?? { entry: "", js: [] }) : selected

  const registration = bare ? undefined : registrationOf(pageContext.manifest)
  const policy = await documentPolicy(documentContext, event, {
    mode,
    nonce,
    head: documentHead,
    adapterHashes: scriptHashes ?? [],
    bare: unscripted,
    path: url.pathname,
    assets: sources,
    registration,
    foreign: foreignAssets?.entry,
  })
  return { rulesText, restoreText, tapsText, policy, registration }
}

type PageMarkup = ReturnType<typeof pageMarkup>

function pageMarkup(
  pageContext: PageDocumentServices,
  event: HamurEvent,
  { page, started, reads }: PageView,
  {
    rendered,
    assets,
    scripts,
    cached,
  }: {
    rendered: RenderedPage
    assets: PageAssets
    scripts: PageScripts
    cached: boolean
  },
) {
  const { islandPage, serverRendered } = page
  const { nonce, trace } = started
  const { deferred } = reads
  const { result, unsettled } = rendered
  const { bare } = rendered.mode
  const { documentHead, islands, foreignRendered, shipped, unscripted, triggered, foreignAssets, selected } = assets
  const { rulesText, tapsText, policy, registration } = scripts
  const { documentContext, spaLoader, minifyBody } = pageContext

  const routeTags = routeAssetTags(pageContext, selected, {
    nonce,
    bare: bare || islandPage !== undefined || triggered !== "",
    islands: shipped ?? foreignAssets,
    islandPage: islandPage !== undefined,
  })
  let headTags = withImportMap(
    documentTags(
      documentContext,
      event,
      documentHead.head,
      nonce,
      unscripted,
      tapsText ? startTriggerScript(tapsText, nonce) : "",
      speculationRulesTag(rulesText, nonce),
    ),
    ...(unscripted ? [] : routeTags.styles),
    ...(registration && unscripted ? [importMapTag(registration.importMapSource, nonce)] : []),
    trace && !cached && !bare ? traceMeta(trace) : "",
  )
  if (policy && policy.meta) headTags = withCspMeta(headTags, policy.meta)
  if (result.head) headTags.push(result.head)
  for (const tag of islands?.head ?? foreignRendered?.head ?? []) headTags.push(tag)
  for (const tag of routeTags.assets) headTags.push(tag)
  const written: DeferredWrite | undefined = deferred && {
    ids: deferred.ids,
    pending: [],
    ...(unsettled ? { unsettled } : {}),
  }
  const loader = !serverRendered && !unscripted && spaLoader?.html ? spaLoader : undefined
  const parts: RenderHtmlParts = {
    htmlAttrs: documentHead.htmlAttrs,
    head: headTags,
    bodyAttrs: documentHead.bodyAttrs,
    bodyPrepend: documentHead.bodyOpen,
    body: loader?.location === "within" ? loader.html : typeof result.body === "string" ? minifyBody(result.body) : "",
    bodyAppend: [],
    ...(nonce ? { nonce } : {}),
  }
  return { parts, loader, routeTags, written, registration }
}

function islandPayload(
  pageContext: PageDocumentServices,
  event: HamurEvent,
  { page, started }: PageView,
  data: PageData,
  { islandPlugins }: RenderedPage,
  { islandChunks, waiting }: PageAssets,
) {
  const { manifest } = pageContext
  const { route } = page
  const { app } = started
  const { payload } = data
  return {
    route: islandRoute(route),
    state: payload.state,
    config: payload.config,
    islands: true,
    ...data.path,
    ...(islandChunks ? { chunks: islandChunks } : {}),
    ...(waiting ? { waiting } : {}),
    ...(islandPlugins?.length ? { plugins: islandPlugins } : {}),
    ...(payload.documentComponents ? { documentComponents: payload.documentComponents } : {}),
    ...islandModules(
      app?.modulePayload,
      !manifest.islands
        ? Object.keys(app?.modulePayload ?? {})
        : islandPlugins
          ? islandPayloadKeys(manifest.islands, islandPlugins)
          : [],
    ),
    ...pageContext.baseField,
    ...pageContext.originField(event),
  }
}

function appendPageScripts(
  pageContext: PageDocumentServices,
  event: HamurEvent,
  view: PageView,
  {
    data,
    rendered,
    assets,
    scripts,
    markup,
  }: {
    data: PageData
    rendered: RenderedPage
    assets: PageAssets
    scripts: PageScripts
    markup: PageMarkup
  },
) {
  const { payload } = data
  const { page, started } = view
  const { url, match, lost, caught } = page
  const { nonce, app, layout } = started
  const { documentHead, shipped, unscripted, triggered, foreignAssets, pageChunks, waiting } = assets
  const { restoreText } = scripts
  const { parts, loader, routeTags, written, registration } = markup
  const { chain } = match
  const { dev, baseField, appId, payloadTag, env, renderPreload, prefetchURLs } = pageContext
  const { bodyAppend } = parts
  if (unscripted) {
    if (registration) {
      if (baseField.baseURL !== undefined) bodyAppend.push(payloadTag(event, url, baseField, nonce, app))
      bodyAppend.push(routeTags.register)
    }
  } else {
    if (shipped) {
      bodyAppend.push(
        payloadTag(event, url, islandPayload(pageContext, event, view, data, rendered, assets), nonce, app),
      )
    } else {
      if (restoreText) bodyAppend.push(scrollRestoreScript(restoreText, nonce))
      bodyAppend.push(
        payloadTag(
          event,
          url,
          pageChunks ? { ...payload, chunks: { ...pageChunks }, ...(waiting ? { waiting } : {}) } : payload,
          nonce,
          app,
          payloadScript,
          written,
        ),
      )
    }
    bodyAppend.push(env ? envScript(env, nonce, taintCheck(event, dev), appId) : "")
    if (routeTags.preloads) bodyAppend.push(routeTags.preloads)
    if (!shipped)
      bodyAppend.push(
        triggered
          ? startTriggerScript(
              triggered,
              nonce,
              renderPreload && prefetchURLs.length && !lost && !caught?.failure ? renderKeys(chain, layout) : undefined,
            )
          : routeTags.entry,
      )
    if (shipped || foreignAssets?.entry) bodyAppend.push(routeTags.islandEntry)
    bodyAppend.push(routeTags.register)
  }
  for (const tag of documentHead.bodyClose) bodyAppend.push(tag)
  if (loader?.location === "body") parts.bodyAppend.unshift(loader.html)
}

function pageTail(
  pageContext: PageTailContext,
  event: HamurEvent,
  rule: RouteRule,
  { page, started }: PageView,
  rendered: RenderedPage,
) {
  const { url, route } = page
  const { nonce, app } = started
  const { renderedTree } = rendered
  const { bare } = rendered.mode
  const { log, warnedSsr, writeDecisions, appId, payloadTag } = pageContext
  const seen = app && !bare ? moduleEntries(app.modulePayload) : undefined
  return () => {
    if (app) for (const error of takeLateRenderErrors(app)) void reportCaughtRender(pageContext, error, event, app)
    if (renderedTree) {
      for (const { parent, child } of missingOutlets(renderedTree, route)) {
        const line = diagnostic(HAMUR_W1238, { parent, child })
        if (!rememberWarning(warnedSsr, line)) continue
        log.hamur.warn(line)
      }
    }
    if (app && seen && !keptByHeaders(pageContext, event, rule)) writeDecisions(app, event)
    const late = app && seen && lateModules(app.modulePayload, seen)
    return late
      ? payloadTag(event, url, late, nonce, app, (modules, tagNonce, tagApp, taint) =>
          modulesScript(modules, tagNonce, tagApp, taint, appId),
        )
      : ""
  }
}

export async function runHtmlHooks(
  hooks: DocumentContext["hooks"],
  parts: RenderHtmlParts,
  body: RenderResult["body"],
) {
  try {
    await hooks.callHook("render:html", parts)
  } catch (error) {
    if (typeof body !== "string") void body.cancel(error).catch(() => {})
    throw error
  }
}

export type PageOutput = Awaited<ReturnType<typeof pageDocument>>

export async function pageDocument(
  pageContext: PageDocumentServices,
  event: HamurEvent,
  rule: RouteRule,
  view: PageView,
  { data, rendered, cached }: { data: PageData; rendered: RenderedPage; cached: boolean },
) {
  const { page, started } = view
  const { serverRendered, route } = page
  const { nonce, app, hints } = started
  const { result } = rendered
  const { streaming } = rendered.mode
  const { hooks, subresources } = pageContext

  const assets = pageAssets(pageContext, event, view, data.payload, rendered)
  const scripts = await pageScripts(pageContext, event, rule, view, rendered, assets)
  const markup = pageMarkup(pageContext, event, view, { rendered, assets, scripts, cached })
  appendPageScripts(pageContext, event, view, { data, rendered, assets, scripts, markup })
  const tail = pageTail(pageContext, event, rule, view, rendered)
  const { parts, routeTags, written } = markup
  const { modules: preloadURLs, preloads } = routeTags
  await runHtmlHooks(hooks, parts, result.body)
  const { status, statusText, headers } = event.response
  if (hints.length && !calledNoStore(event) && !/(^|[\s,])no-store([\s,=]|$)/i.test(headers.get("cache-control") ?? ""))
    appendLinks(headers, hints)
  requestState(event).sent = true

  const transform =
    app && serverRendered && streaming && hasHook(hooks, "render:stream")
      ? (stream: ReadableStream<Uint8Array>) => streamHooks(pageContext, stream, event, route)
      : undefined
  const preloaded =
    typeof result.body === "string"
      ? undefined
      : { tags: preloads, script: () => modulePreloadScript(preloadURLs, nonce, subresources) }

  return {
    parts,
    pending: written?.pending,
    options: {
      status,
      statusText,
      headers,
      tail,
      policy: scripts.policy,
      template: started.template,
      transform,
      preloads: preloaded,
    },
  }
}

export async function buildShell(
  pageContext: PageDocumentServices,
  { page, started, reads }: PageView,
  rendered: RenderedPage,
  document: PageOutput,
  building: NonNullable<LoadedPage["building"]>,
) {
  const { url } = page
  const { app, template } = started
  const { deferred, readEntries } = reads
  const { result } = rendered
  const {
    parts,
    pending,
    options: { status, statusText, headers, tail },
  } = document
  const { rootId, root, teleport } = pageContext
  const unsettled = deferred?.unsettled()
  const sent = new Set(pending)
  const unfilled = readEntries.find((_, id) => unsettled?.has(id) && !sent.has(id))
  if (unfilled) {
    building.refused = `${url.pathname} has the lazy read "${unfilled.read}" and no page payload, as an island page has none, so nothing fills its hole in the shell; remove lazy from the read`
    return new Response(null, { status: 500 })
  }
  const late = tail()
  const html = `${documentStart(parts, rootId, root, template)}${parts.body}${documentEnd(parts, result.teleports, teleport, root, template, false, late)}`
  const end = documentClose(template)
  building.shell = {
    html,
    end,
    holes: [
      ...(pending ?? []).map((id): ShellHole => {
        const { level, read } = readEntries[id]!
        return { kind: "deferred", id, level, read }
      }),
      ...(app ? await serverIslandHoles(app) : []),
    ],
  }
  const answer = new Headers(headers)
  answer.set("content-type", HTML_TYPE)
  return new Response(`${html}${end}`, { status, ...(statusText ? { statusText } : {}), headers: answer })
}

/** Whether the headers of a streamed page, which left before its late decisions were made, let a cache keep it. */
function keptByHeaders(context: Pick<PageTailContext, "cdnCacheHeader">, event: HamurEvent, rule: RouteRule): boolean {
  const { cdnCacheHeader } = context
  if (calledNoStore(event)) return false
  const headers = event.response.headers
  const kept = /public|s-maxage|max-age=[1-9]/i
  if (kept.test(headers.get("cache-control") ?? "")) return true
  for (const name of CDN_CACHE_HEADERS) if (headers.has(name)) return true
  if (cdnCacheHeader && headers.has(cdnCacheHeader)) return true
  if (!rule.headers) return false
  for (const [name, value] of ruleHeaders(rule)) {
    if (value === false) continue
    const key = name.toLowerCase()
    if (
      CDN_CACHE_HEADERS.includes(key) ||
      key === cdnCacheHeader?.toLowerCase() ||
      (key === "cache-control" && kept.test(value))
    )
      return true
  }
  return false
}

/** The document through each `render:stream` hook in order; a stream a hook left unread is cancelled. */
async function streamHooks(
  context: Pick<PageReporting, "hooks">,
  source: ReadableStream<Uint8Array>,
  event: HamurEvent,
  route: ResolvedRoute,
): Promise<ReadableStream<Uint8Array>> {
  const { hooks } = context
  let stream = source
  try {
    await hookEach(hooks, "render:stream", async (hook) => {
      const next = await hook(stream, { event, route })
      if (!next || next === stream) return
      if (!stream.locked) void stream.cancel().catch(() => {})
      stream = next
    })
  } catch (error) {
    if (!stream.locked) void stream.cancel(error).catch(() => {})
    throw error
  }
  return stream
}
interface PageScriptsContext extends AssetSettings {
  speculation: Record<SpeculationKind, string> | undefined
  speculationHashes: Partial<Record<SpeculationKind, Promise<string>>>
  documentContext: DocumentContext
  rootId: string
  triggerHash?: Promise<string>
  heldTaps: HeldTapsTexts | undefined
}

interface PageTailContext extends PageReporting {
  cdnCacheHeader: string | undefined
  log: { hamur: Pick<Logger, "warn"> }
  warnedSsr: Set<string>
  writeDecisions: (app: AppContext, event: HamurEvent) => void
  appId: string
  payloadTag: (
    event: HamurEvent,
    url: URL,
    payload: unknown,
    nonce: string | undefined,
    app?: AppContext,
    script?: typeof payloadScript,
    deferred?: DeferredWrite,
  ) => string
}

export interface PageDocumentServices extends PageScriptsContext, PageTailContext {
  spaLoader: { html: string; location: "body" | "within" } | undefined
  minifyBody: (html: string) => string
  importMap: string
  baseField: { baseURL?: string }
  originField: (event: HamurEvent) => { origin?: string }
  env: Record<string, unknown> | undefined
  renderPreload: boolean
  prefetchURLs: string[]
  root: RootElement
  teleport: TeleportElement
}
