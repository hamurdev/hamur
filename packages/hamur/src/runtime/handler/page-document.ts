import type { ResolvedRoute, RenderResult } from "../../adapter/types.ts"
import type { RouteRule } from "../../config/types.ts"
import type { DeferredWrite } from "../../shared/serialize.ts"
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
  rootOpen,
  type RenderHtmlParts,
  startTriggerScript,
  withImportMap,
} from "../document.ts"
import { scrollRestoreHash, scrollRestoreScript, scrollRestoreText } from "../scroll-restore.ts"
import { notesOf } from "./notes.ts"
import { appendLinks } from "../../server/early-hints.ts"
import { taintCheck } from "../../server/taint.ts"
import { type TraceState, markStreamBody } from "../../server/telemetry/trace.ts"
import { takeLateRenderErrors } from "../../adapter/boundary.ts"
import { serverIslandHoles } from "../../app/server-island.ts"
import { withCspMeta, cspMetaTag, cspPolicy, hasUnrecordedScript } from "../csp.ts"
import { renderKeys } from "../../shared/render-keys.ts"
import { missingOutlets } from "../../adapter/outlet.ts"
import { HAMUR_W1238 } from "../../shared/diagnostics/build/HAMUR_W1238.ts"
import { calledNoStore } from "../../server/cache.ts"
import { hookEach } from "../../hooks/index.ts"
import { CDN_CACHE_HEADERS, type ShellHole } from "../../shared/shells.ts"
import { formatTraceparent } from "../../server/telemetry/traceparent.ts"
import {
  islandModules,
  islandPayloadKeys,
  islandRoute,
  routeAssetTags,
  pageAssets,
  type PageAssets,
  registrationOf,
  type PolicySources,
} from "./assets.ts"
import { reportCaughtRender } from "./errors.ts"
import type { PageRenderContext, LoadedPage, StartedPage, RenderedPage, PageView, PageData } from "./render.ts"
import type { PageReads } from "./reads.ts"
import { inputOf, type HamurEvent } from "../../server/event.ts"
import type { DocumentTemplate } from "../../shared/document-template.ts"
import type { DocumentPolicy } from "./standalone.ts"
import { inlineScriptsOf, inlineStylesOf, scriptDigestsOf, type HeadRender } from "../../app/head.ts"
import { ISLAND_ELEMENTS_RULE } from "../../app/island.ts"
import { createNonce, requestNonce } from "../../server/csp.ts"
import { drainIfReady, holdBody, markReadyBody } from "../../server/handler.ts"
import { cspHash } from "../../shared/csp.ts"
import { isPrerender, markNonce } from "../../shared/prerender.ts"
import { diagnostic } from "../../shared/diagnostic-link.ts"
import { HAMUR_W2022 } from "../../shared/diagnostics/server/HAMUR_W2022.ts"
import { relay, NOINDEX_VALUE, type DocumentContext } from "./document.ts"

export const HTML_HEADERS = { "content-type": "text/html; charset=utf-8" }

const NOINDEX_META = `<meta name="robots" content="${NOINDEX_VALUE}">`
const ROBOTS_META = /^<meta\s(?=[^>]*\bname="robots")/i

const encoder = /* @__PURE__ */ new TextEncoder()

// Node reads a Response made from a Blob asynchronously part by part, which costs more than the copy.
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
  context: DocumentContext,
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

function sourcesFor(
  context: DocumentContext,
  assets: PolicySources,
  bare: boolean,
  registered: boolean,
  foreign: string,
) {
  const variants = assets.variants && !foreign ? (assets.variants.sources ??= new Map()) : undefined
  const key = Number(bare) + 2 * Number(registered)
  let found = variants?.get(key)
  if (!found) {
    const { manifest } = context
    const registration = registered ? registrationOf(manifest) : undefined
    const integrity: string[] = []
    for (const url of [
      ...(bare ? [] : [assets.entry, ...assets.js, ...(foreign ? [foreign] : [])]),
      ...(registration?.files ?? []),
    ]) {
      const digest = manifest.integrity?.[url]
      if (digest) integrity.push("'" + digest + "'")
    }
    found = { integrity, policies: variants && new Map() }
    variants?.set(key, found)
  }
  return found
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
  mode: "nonce" | "hash",
  nonce: string | undefined,
  head: HeadRender,
  adapterHashes: readonly string[],
  bare: boolean,
  path: string,
  assets: PolicySources,
  registered = false,
  fixedScripts?: string[],
  foreign = "",
): Promise<DocumentPolicy> {
  const { dev, csp, cspHeader, manifest, importMapSource, earlyText, devScripts } = context
  if (mode === "nonce") return { header: [cspHeader!, cspPolicy(csp!, { nonce })], path }
  const registration = registered ? registrationOf(manifest) : undefined
  const selected = sourcesFor(context, assets, bare, registered, foreign)
  const digests = scriptDigestsOf(head)
  const integrity = digests.length ? [...selected.integrity, ...digests] : selected.integrity
  const hashes: string[] = []
  if (importMapSource && !bare) hashes.push(await (context.importMapHash ??= cspHash(importMapSource)))
  if (registration?.importMapSource && bare)
    hashes.push(await (registration.importMapHash ??= cspHash(registration.importMapSource)))
  if (earlyText && !bare) hashes.push(await (context.earlyHash ??= cspHash(earlyText)))
  const inline = inlineScriptsOf(head)
  for (const text of inline) hashes.push(await cspHash(text))
  const fixed =
    fixedScripts &&
    fixedScripts.length === adapterHashes.length &&
    fixedScripts.every((hash, i) => hash === adapterHashes[i])
  for (const hash of adapterHashes) hashes.push(hash)
  const styles = inlineStylesOf(head)
  const styleHashes = styles.length ? await Promise.all([...new Set(styles)].map(styleHash)) : []
  if (isPrerender(inputOf(event)))
    return csp!.reportOnly
      ? { path }
      : { meta: cspMetaTag(cspPolicy(csp!, { hashes, styleHashes, integrity }, true)), path }
  const recorded = dev
    ? new Set([...hashes, ...(await (context.devScriptHashes ??= Promise.all(devScripts.map(cspHash))))])
    : undefined
  const key =
    selected.policies && fixed && !dev && !digests.length && !inline.length && !styles.length
      ? hashes.join(" ")
      : undefined
  let policy = key === undefined ? undefined : selected.policies!.get(key)
  if (policy === undefined) {
    policy = cspPolicy(csp!, { hashes, styleHashes, integrity })
    if (key !== undefined) selected.policies!.set(key, policy)
  }
  return {
    header: [cspHeader!, policy],
    ...(recorded ? { recorded } : {}),
    path,
  }
}

/** `hamur dev`: one warning per path for an inline script of a hash document that Hamur and the adapter did not write. */
async function warnUnrecorded(context: DocumentContext, html: string, policy: DocumentPolicy): Promise<void> {
  const { scannedPaths, log } = context
  if (!policy.recorded || scannedPaths.has(policy.path)) return
  if (!(await hasUnrecordedScript(html, policy.recorded))) return
  scannedPaths.add(policy.path)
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
  headers.set("content-type", HTML_HEADERS["content-type"])
  if (parts.nonce) headers.set("cache-control", "no-store")
  if (policy?.header && !headers.has("content-security-policy") && !headers.has(policy.header[0])) {
    headers.set(policy.header[0], policy.header[1])
    for (const [name, value] of reportingHeader) headers.set(name, value)
  }
  const start = documentStart(parts, rootId, root, template, (context.rootOpening ??= rootOpen(rootId, root)))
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
  if (!scripts) return answer(relay(body, start, end, undefined, undefined, source, shell))
  let closed = false
  const rest = async () => {
    if (closed) return undefined
    const script = await scripts()
    if (script !== undefined) return script
    closed = true
    return documentClose(template)
  }
  return answer(relay(body, start, () => end(false), stop, rest, source, shell))
}

const traceMeta = (trace: TraceState) =>
  `<meta name="traceparent" content="${formatTraceparent(trace.traceId!, trace.span!.spanId, true)}">`

type PageScripts = Awaited<ReturnType<typeof pageScripts>>

async function pageScripts(
  pageContext: PageRenderContext,
  event: HamurEvent,
  rule: RouteRule,
  page: LoadedPage,
  started: StartedPage,
  rendered: RenderedPage,
  assets: PageAssets,
) {
  const { url, islandPage, serverRendered } = page
  const { nonce, mode, scriptHashes } = started
  const { documentHead, shipped, unscripted, triggered, foreignAssets, selected } = assets
  const { bare } = rendered.mode
  const { appId, speculation, speculationHashes, documentContext, rootId } = pageContext
  const fixedScripts = scriptHashes?.length === 0 ? ([] as string[]) : undefined
  const addHash = (hash: string) => {
    fixedScripts?.push(hash)
    scriptHashes?.push(hash)
  }
  const kind = unscripted ? "bare" : islandPage ? "islands" : "client"
  const rulesText = speculation && rule.speculation !== false ? speculation[kind] : ""
  if (rulesText && scriptHashes) addHash(await (speculationHashes[kind] ??= cspHash(rulesText)))
  if (triggered && scriptHashes) addHash(await (pageContext.triggerHash ??= cspHash(triggered)))
  // A page that starts on an event has no navigator to keep the position while it is read, so the browser restores it.
  const restoreText =
    serverRendered && !unscripted && islandPage === undefined && !triggered
      ? (pageContext.restoreText ??= scrollRestoreText(rootId, appId))
      : ""
  if (restoreText && scriptHashes) addHash(await scrollRestoreHash(restoreText))
  const tapsText =
    unscripted || triggered || !(serverRendered || islandPage)
      ? undefined
      : pageContext.heldTaps?.[islandPage ? "islands" : "page"]
  if (tapsText && scriptHashes) addHash(await scrollRestoreHash(tapsText))
  const sources = islandPage ? (shipped ?? { entry: "", js: [] }) : selected
  const policy =
    mode &&
    (await documentPolicy(
      documentContext,
      event,
      mode,
      nonce,
      documentHead,
      scriptHashes ?? [],
      unscripted,
      url.pathname,
      sources,
      !bare,
      fixedScripts,
      foreignAssets?.entry,
    ))
  return { rulesText, restoreText, tapsText, policy }
}

type PageMarkup = Awaited<ReturnType<typeof pageMarkup>>

function pageMarkup(
  pageContext: PageRenderContext,
  event: HamurEvent,
  page: LoadedPage,
  started: StartedPage,
  reads: PageReads,
  rendered: RenderedPage,
  assets: PageAssets,
  scripts: PageScripts,
  cached: boolean,
) {
  const { islandPage, serverRendered } = page
  const { nonce, trace } = started
  const { deferred } = reads
  const { result, unsettled } = rendered
  const { bare } = rendered.mode
  const { documentHead, islands, foreignRendered, shipped, unscripted, triggered, foreignAssets, selected } = assets
  const { rulesText, tapsText, policy } = scripts
  const { manifest, documentContext, spaLoader, minifyBody } = pageContext
  const routeTags = routeAssetTags(
    pageContext,
    selected,
    nonce,
    bare || islandPage !== undefined || triggered !== "",
    shipped ?? foreignAssets,
    islandPage !== undefined,
  )
  const registration = bare ? undefined : registrationOf(manifest)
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

function appendPageScripts(
  pageContext: PageRenderContext,
  event: HamurEvent,
  page: LoadedPage,
  started: StartedPage,
  data: PageData,
  rendered: RenderedPage,
  assets: PageAssets,
  scripts: PageScripts,
  markup: PageMarkup,
) {
  const { payload } = data
  const { url, match, lost, caught, route } = page
  const { nonce, app, layout } = started
  const { islandPlugins } = rendered
  const { documentHead, shipped, islandChunks, unscripted, triggered, foreignAssets, pageChunks, waiting } = assets
  const { restoreText } = scripts
  const { parts, loader, routeTags, written, registration } = markup
  const { chain } = match
  const { dev, manifest, baseField, appId, payloadTag, env, renderPreload, prefetchURLs } = pageContext
  const { bodyAppend } = parts
  if (unscripted) {
    if (registration) {
      if (baseField.baseURL !== undefined) bodyAppend.push(payloadTag(event, url, baseField, nonce, app))
      bodyAppend.push(routeTags.register)
    }
  } else {
    if (shipped) {
      bodyAppend.push(
        payloadTag(
          event,
          url,
          {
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
          },
          nonce,
          app,
        ),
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
  pageContext: PageRenderContext,
  event: HamurEvent,
  rule: RouteRule,
  page: LoadedPage,
  started: StartedPage,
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
        if (warnedSsr.has(line)) continue
        warnedSsr.add(line)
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

export type PageOutput = Awaited<ReturnType<typeof pageDocument>>

export async function pageDocument(
  pageContext: PageRenderContext,
  event: HamurEvent,
  rule: RouteRule,
  { page, started, reads, errors }: PageView,
  data: PageData,
  rendered: RenderedPage,
  cached: boolean,
) {
  const { serverRendered, route } = page
  const { nonce, app, hints } = started
  const { result } = rendered
  const { streaming } = rendered.mode
  const { hooks, subresources } = pageContext

  const assets = pageAssets(pageContext, event, page, started, errors, data.payload, rendered)
  const scripts = await pageScripts(pageContext, event, rule, page, started, rendered, assets)
  const markup = pageMarkup(pageContext, event, page, started, reads, rendered, assets, scripts, cached)
  appendPageScripts(pageContext, event, page, started, data, rendered, assets, scripts, markup)
  const tail = pageTail(pageContext, event, rule, page, started, rendered)
  const { parts, routeTags, written } = markup
  const { modules: preloadURLs, preloads } = routeTags
  await (pageContext.documentHooks.html ? hooks.callHook("render:html", parts) : undefined)
  const { status, statusText, headers } = event.response
  if (hints.length && !calledNoStore(event) && !/(^|[\s,])no-store([\s,=]|$)/i.test(headers.get("cache-control") ?? ""))
    appendLinks(headers, hints)
  notesOf(event).sent = true

  const transform =
    app && serverRendered && streaming && pageContext.documentHooks.stream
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
  pageContext: PageRenderContext,
  page: LoadedPage,
  started: StartedPage,
  reads: PageReads,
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
  answer.set("content-type", HTML_HEADERS["content-type"])
  return new Response(`${html}${end}`, { status, ...(statusText ? { statusText } : {}), headers: answer })
}

/** Whether the headers of a streamed page, which left before its late decisions were made, let a cache keep it. */
function keptByHeaders(context: PageRenderContext, event: HamurEvent, rule: RouteRule): boolean {
  const { cdnCacheHeader, ruleHeaders } = context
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
  context: PageRenderContext,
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
