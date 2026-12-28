import type { DocumentContext } from "./document.ts"
import { wholeResult, type PageStream } from "./page-stream.ts"
import { documentPolicy, documentTags, respond, runHtmlHooks } from "./page-document.ts"
import type { AdapterServerEntry, Payload, RenderContext, RenderTree } from "../../adapter/types.ts"
import type { AppConfigs, AppContext } from "../../app/app.ts"
import type { AppHooks } from "../../app/hooks.ts"
import type { Hooks } from "../../hooks/index.ts"
import type { ErrorPhase, ErrorReporter } from "../../server/error-context.ts"
import type { HamurEvent } from "../../server/event.ts"
import type { ServerHooks } from "../../server/plugin.ts"
import type { SiteConfig } from "../../shared/site.ts"
import { documentErrorStore, type ErrorPageProps, type HamurError } from "../../app/error.ts"
import { beginIslandPage, renderedIslands } from "../../app/island.ts"
import { renderedServerIslands } from "../../app/server-island.ts"
import { createHead, preloadPageScripts, type Head } from "../../app/head.ts"
import { sealResponse, unsealResponse } from "../../app/response.ts"
import { errorRoute } from "../../app/routes.ts"
import { requestNonce } from "../../server/csp.ts"
import { DiagnosticError } from "../../shared/diagnostic-link.ts"
import { HAMUR_E2106 } from "../../shared/diagnostics/server/HAMUR_E2106.ts"
import { isDraftRequest } from "../../server/draft.ts"
import { taintCheck } from "../../server/taint.ts"
import { prerenderFields, type RedirectPageProps } from "../../shared/prerender.ts"
import { chunkClosure, type IndexedManifest } from "../chunk-closure.ts"
import { renderedDocumentComponents } from "../../app/document-names.ts"
import {
  chunkTable,
  clientDocumentComponents,
  documentComponentAssets,
  islandAssets,
  islandModules,
  islandPageRender,
  islandPayloadKeys,
  islandPluginJs,
  islandPluginsOf,
  islandRoute,
  registrationOf,
  tableIslandKeys,
  waitingOf,
} from "./assets.ts"
import { requestState } from "./request-state.ts"
import { withCspMeta } from "../csp.ts"
import {
  assetTags,
  entryScript,
  modulePreloads,
  envScript,
  importMapTag,
  startTriggerScript,
  stylePreloads,
  withImportMap,
  type HeldTapsTexts,
  type RenderHtmlParts,
  type Subresources,
} from "../document.ts"
import { placePrehydrate } from "../prehydrate.ts"
import { scrollRestoreHash } from "../scroll-restore.ts"
import { recordingHead, type ServerComponentModule } from "../server-components.ts"

export type DocumentPolicy = { header?: [string, string]; meta?: string; recorded?: ReadonlySet<string>; path: string }

/**
 * What a page of one component rendered outside the page tree reads: a server-only component or a server island, the
 * error page and `app/redirect.<ext>`. It sets the payload of a `renderPage` request and marks the event sent.
 */
export interface StandaloneContext extends PageStream {
  scripts: boolean
  heldTaps: HeldTapsTexts | undefined
  /** `Adapter.resumes` of a `hamur build`: the document's page scripts start by themselves, as nothing hydrates. */
  resumes: boolean
  env: Record<string, unknown> | undefined
  manifest: IndexedManifest
  redirectPage: unknown
  importMap: string
  subresources: Subresources
  deploymentField: { deploymentId?: string }
  baseField: { baseURL?: string }
  hooks: Hooks<ServerHooks & AppHooks>
  adapter: AdapterServerEntry
  adapterName: string | undefined
  islandDirectives: readonly string[]
  /** In dev, warns of a private runtime config value in `text`. */
  checkSecrets: (event: HamurEvent, url: URL, text: string) => void
  renderBase: string
  hrefOf: (event: HamurEvent) => RenderContext["href"]
  configsOf: (event: HamurEvent) => { config: AppConfigs }
  buildIdField: () => Promise<{ buildId?: string }>
  routesField: (url: URL) => { routes?: unknown[] }
  /** `payload.path`; `stored`: one answer serves several queries. */
  pathField: (event: HamurEvent, stored?: boolean) => { path?: string }
  originField: (event: HamurEvent) => { origin?: string }
  siteOf: (event: HamurEvent) => SiteConfig | undefined
  createRequestHead: (
    site: SiteConfig | undefined,
    nonce?: string,
    error?: HamurError,
    url?: URL,
    noindex?: boolean,
  ) => Head
  setupApp: (event: HamurEvent, head?: Head) => Promise<AppContext>
  report: (raw: unknown, event: HamurEvent, phase: ErrorPhase, options?: Parameters<ErrorReporter>[3]) => Promise<void>
  documentMode: (event: HamurEvent, cached: boolean) => "nonce" | "hash" | undefined
  documentContext: DocumentContext
  minifyBody: (html: string) => string
  payloadTag: (event: HamurEvent, url: URL, payload: unknown, nonce: string | undefined, app?: AppContext) => string
  lateSignedCookie: (url: URL) => (name: string) => void
  ignoredWrite: (url: URL) => (message: string) => void
  writeDecisions: (app: AppContext, event: HamurEvent) => void
}

/** The HTML and head of a server-only component or a server island rendered alone. */
export async function renderIsolated(
  context: StandaloneContext,
  event: HamurEvent,
  id: string,
  module: ServerComponentModule,
  props: Record<string, unknown>,
) {
  const { setupApp, adapter, configsOf, renderBase, hrefOf, ignoredWrite } = context
  const url = new URL(event.request.url)
  const route = errorRoute(url)
  route.meta.scripts = false
  const recorded = recordingHead(createHead())
  const app = requestState(event).app ?? (await setupApp(event, createHead()))
  app.head = recorded.head
  unsealResponse(app)
  const result = await adapter.render({
    url,
    route,
    tree: { components: [{ id, component: module.default, props }] },
    payload: { route: route.name, data: {}, state: {}, config: configsOf(event).config, serverRendered: true },
    head: recorded.head,
    app,
    stream: false,
    baseURL: renderBase,
    href: hrefOf(event),
  })
  const { body: html } = await wholeResult(context, event, app, result)
  await app.cookies?.flush?.()
  sealResponse(app, ignoredWrite(url))
  return { html, head: recorded.input() }
}

interface StandalonePage {
  tree: RenderTree
  /** The error the page shows: its title and site head. */
  error?: HamurError
  /** `payload.error`. */
  props?: ErrorPageProps
  status: number
  statusText?: string
  /** No payload, no environment and no entry script: the page never hydrates. */
  bare?: boolean
  /** An island page (`meta.hydrate: "islands"`): its `Island`s render, the islands runtime loads only when one did, and the app entry never does. */
  islands?: true
}

/** A page that is one component, no layout and no app root; the error page and `app/redirect.<ext>`. */
export async function standaloneResponse(
  context: StandaloneContext,
  url: URL,
  event: HamurEvent,
  page: StandalonePage,
): Promise<Response> {
  const {
    scripts,
    dev,
    appId,
    env,
    manifest,
    importMap,
    subresources,
    deploymentField,
    baseField,
    hooks,
    adapter,
    adapterName,
    islandDirectives,
    checkSecrets,
    renderBase,
    hrefOf,
    configsOf,
    buildIdField,
    routesField,
    pathField,
    originField,
    siteOf,
    createRequestHead,
    setupApp,
    report,
    documentMode,
    documentContext,
    minifyBody,
    payloadTag,
    lateSignedCookie,
    ignoredWrite,
    writeDecisions,
  } = context
  const { error } = page
  const bare = !scripts || page.bare === true
  const island = page.islands === true
  const scripted = !bare && !island
  const route = errorRoute(url)
  if (bare) route.meta.scripts = false
  if (island) route.meta.hydrate = "islands"
  const payload: Payload = {
    route: route.name,
    data: {},
    state: {},
    config: configsOf(event).config,
    serverRendered: true,
    ...(page.props ? { error: page.props } : {}),
    ...prerenderFields(event.request),
    ...(isDraftRequest(event) ? { draft: true } : {}),
    ...(await buildIdField()),
    ...deploymentField,
    ...routesField(url),
    ...pathField(event),
    ...baseField,
    ...originField(event),
  }
  const asked = requestState(event).pageRender
  if (asked) asked.payload = payload
  const mode = documentMode(event, false)
  const nonce = requestNonce(event)
  const scriptHashes: string[] | undefined = mode === "hash" ? [] : undefined
  const requestHead = createRequestHead(siteOf(event), nonce, error, url)
  const app = requestState(event).app ?? (await setupApp(event, requestHead))
  app.head = requestHead
  if (error)
    await app.hooks
      .callHook("page:error", error)
      .catch((hookError) => report(hookError, event, "hook", { handled: false }))
  unsealResponse(app)
  if (island) {
    if (!adapter.renderComponent)
      throw new DiagnosticError(HAMUR_E2106, { adapter: adapterName ?? "app's", needs: "island pages" })
    if (page.props) app.error = documentErrorStore(page.props, () => Promise.resolve())
    beginIslandPage(app, {
      file: "",
      library: adapterName ?? "",
      render: adapter.renderComponent.bind(adapter),
      context: {
        app,
        url,
        route: islandRoute(route),
        baseURL: renderBase,
        href: hrefOf(event),
        ...(nonce ? { nonce } : {}),
        ...(scriptHashes ? { scriptHashes } : {}),
      },
      taint: taintCheck(event, dev),
      directives: islandDirectives,
      ...(dev ? { checkText: (text: string) => checkSecrets(event, url, text) } : {}),
    })
  }
  const output = await adapter.render({
    url,
    route,
    tree: page.tree,
    payload,
    head: requestHead,
    app,
    stream: false,
    baseURL: renderBase,
    href: hrefOf(event),
    ...(nonce ? { nonce } : {}),
    ...(scriptHashes ? { scriptHashes } : {}),
  })
  const rendered = output.deferred?.length ? await wholeResult(context, event, app, output) : output
  const result = bare ? rendered : await placePrehydrate(rendered, app, nonce, scriptHashes)
  sealResponse(app, ignoredWrite(url))
  if (!bare) payload.state = app.state.dump()
  const documentNames = renderedDocumentComponents(app)
  const clientNames = context.resumes ? [] : clientDocumentComponents(manifest, documentNames)
  if (clientNames.length) payload.documentComponents = clientNames
  const components = documentComponentAssets(manifest, documentNames, scripted && !context.resumes)
  const signedCookies = app.cookies?.signedValues?.(lateSignedCookie(url)) ?? {}
  if (Object.keys(signedCookies).length) payload.signedCookies = signedCookies
  writeDecisions(app, event)
  if (Object.keys(app.modulePayload).length) payload.modules = app.modulePayload
  const islandRender = island && manifest.islands ? islandPageRender(app) : undefined
  const islandPlugins = islandRender ? islandPluginsOf(manifest.islands!, islandRender) : undefined
  await app.hooks.callHook("app:rendered", {
    ...(typeof result.body === "string" ? { html: result.body } : {}),
    payload,
    route,
    ...(islandPlugins ? { islandPlugins } : {}),
  })
  const renderedHead = requestHead.render()
  const documentHead = scripted && !context.resumes ? preloadPageScripts(renderedHead) : renderedHead
  const roots = [...(manifest.app?.js ?? []), ...(manifest.plugins?.js ?? []), ...components.js]
  const assets = {
    entry: manifest.entry,
    js: chunkClosure(manifest, roots),
    css: manifest.css,
    componentCss: components.css,
  }
  const islands = island ? renderedIslands(app) : undefined
  const shipped =
    !bare && islands && (islands.keys.length > 0 || renderedServerIslands(app).length > 0) && manifest.islands
      ? islandAssets(manifest, manifest.islands, islands.keys, islands.lazy, islandPlugins)
      : undefined
  const islandChunks =
    shipped && islands
      ? chunkTable(
          manifest,
          islandPluginJs(manifest.islands!, islandPlugins ?? []),
          tableIslandKeys(islands.keys, false, islandPlugins, islands.lazy),
          appId,
        )
      : undefined
  const waiting =
    shipped && islands
      ? waitingOf(manifest, islands.lazy, [shipped.entry, ...shipped.js], false, subresources.crossOrigin)
      : undefined
  const unscripted = !scripted && !shipped
  const styles = { ...assets, islandCss: shipped?.css, held: manifest.islands?.held }
  const pageChunks = scripted ? chunkTable(manifest, roots, [], appId) : undefined
  const tapsText = unscripted ? undefined : context.heldTaps?.[island ? "islands" : "page"]
  if (tapsText && scriptHashes) scriptHashes.push(await scrollRestoreHash(tapsText))

  const registration = bare ? undefined : registrationOf(manifest)
  const policy = await documentPolicy(documentContext, event, {
    mode,
    nonce,
    head: documentHead,
    adapterHashes: scriptHashes ?? [],
    bare: unscripted,
    path: url.pathname,
    assets: island ? (shipped ?? { entry: "", js: [] }) : assets,
    registration,
  })
  const head = [
    ...withImportMap(
      documentTags(
        documentContext,
        event,
        documentHead.head,
        nonce,
        unscripted,
        tapsText ? startTriggerScript(tapsText, nonce) : "",
      ),
      ...(!unscripted && importMap ? stylePreloads(styles, nonce, subresources) : []),
      ...(registration && unscripted ? [importMapTag(registration.importMapSource, nonce)] : []),
    ),
    ...(result.head ? [result.head] : []),
    ...assetTags(styles, nonce, subresources),
    ...(islands?.head ?? []),
  ]
  const started = shipped ?? (scripted ? assets : undefined)
  const preloads = started ? modulePreloads([started.entry, ...started.js], nonce, subresources) : ""
  const parts: RenderHtmlParts = {
    htmlAttrs: documentHead.htmlAttrs,
    head: policy && policy.meta ? withCspMeta(head, policy.meta) : head,
    bodyAttrs: documentHead.bodyAttrs,
    bodyPrepend: documentHead.bodyOpen,
    body: typeof result.body === "string" ? minifyBody(result.body) : "",
    bodyAppend: shipped
      ? [
          payloadTag(
            event,
            url,
            {
              route: islandRoute(route),
              state: payload.state,
              config: payload.config,
              islands: true,
              ...pathField(event),
              ...(islandChunks ? { chunks: islandChunks } : {}),
              ...(waiting ? { waiting } : {}),
              ...(page.props ? { error: page.props } : {}),
              ...(islandPlugins?.length ? { plugins: islandPlugins } : {}),
              ...(clientNames.length ? { documentComponents: clientNames } : {}),
              ...islandModules(
                app.modulePayload,
                islandPlugins && manifest.islands ? islandPayloadKeys(manifest.islands, islandPlugins) : [],
              ),
              ...baseField,
              ...originField(event),
            },
            nonce,
            app,
          ),
          envScript(env, nonce, taintCheck(event, dev), appId),
          ...(preloads ? [preloads] : []),
          entryScript(shipped.entry, nonce, subresources),
          entryScript(manifest.registerSW ?? "", nonce, subresources),
          ...documentHead.bodyClose,
        ]
      : scripted
        ? [
            payloadTag(event, url, pageChunks ? { ...payload, chunks: pageChunks } : payload, nonce, app),
            envScript(env, nonce, taintCheck(event, dev), appId),
            ...(preloads ? [preloads] : []),
            entryScript(manifest.entry, nonce, subresources),
            entryScript(manifest.registerSW ?? "", nonce, subresources),
            ...documentHead.bodyClose,
          ]
        : [
            ...(registration
              ? [
                  ...(baseField.baseURL === undefined ? [] : [payloadTag(event, url, baseField, nonce, app)]),
                  entryScript(manifest.registerSW!, nonce, subresources),
                ]
              : []),
            ...documentHead.bodyClose,
          ],
    ...(nonce ? { nonce } : {}),
  }
  await runHtmlHooks(hooks, parts, result.body)
  requestState(event).sent = true
  const answer =
    scriptHashes && typeof result.body !== "string" ? await wholeResult(context, event, app, result) : result
  return respond(documentContext, answer, parts, {
    status: page.status,
    headers: event.response.headers,
    statusText: page.statusText,
    policy,
  })
}

/** `app/redirect.<ext>` as the whole page of a redirect page, with `{ from, to, status }`. */
export async function redirectPageResponse(
  context: StandaloneContext,
  url: URL,
  event: HamurEvent,
  props: RedirectPageProps,
): Promise<Response> {
  return standaloneResponse(context, url, event, {
    tree: { components: [{ id: "redirect", component: context.redirectPage, props: { ...props } }] },
    status: 200,
    bare: true,
  })
}
