import { hasHook, mayRunHook, watchHooks } from "../../hooks/index.ts"
import { loadModules, type LazyRoute, type PageModule } from "../../app/routes.ts"
import { keepsImports } from "../../shared/memo-import.ts"
import { pageOptions } from "./page-options.ts"
import type { AdapterServerEntry } from "../../adapter/types.ts"
import type { RedirectPageProps } from "../../shared/prerender.ts"
import { createRendering, type RenderServices } from "./rendering.ts"
import { post, type submitForm, type FormContext } from "./form.ts"
import { redirectPageResponse, renderIsolated } from "./standalone.ts"
import { requestOf } from "../../shared/request-input.ts"
import type { RouteRule } from "../../config/types.ts"
import { runtimeConfigOf, type AppContext } from "../../app/app.ts"
import type { Head } from "../../app/head.ts"
import { inputOf, type HamurEvent } from "../../server/event.ts"
import type { ShellContext, shellStep } from "./shell.ts"
import { pageResponse, resolveScripts, type PageRenderContext } from "./render.ts"
import { documentMode } from "./page-document.ts"
import { readsOf, type ReadsContext } from "./reads.ts"
import { findRoute, matchRoute } from "./match.ts"
import { ruleHeaders } from "./response.ts"
import { notFailedByRedirect, sampledTrace, tracedMiddleware, tracedRead } from "./tracing.ts"
import { callErrorHook, maskedValue, maskRendered, normalizeError, rendered, report } from "./errors.ts"
import { notesOf } from "./notes.ts"
import type { HandlerValues } from "./options.ts"

/** Folder metadata must be read from its current exports on every request. */
export function createPageLoader() {
  const loaded = new WeakMap<LazyRoute[], PageModule[]>()
  return async (chain: LazyRoute[]) => {
    if (!keepsImports() || !chain.length || chain.some((entry) => entry.folderConfig?.length)) return loadModules(chain)
    const known = loaded.get(chain)
    if (known) return known
    const modules = await loadModules(chain)
    loaded.set(chain, modules)
    return modules
  }
}

export interface PageInstallers {
  adapter: AdapterServerEntry
  submitForm?: typeof submitForm
  shellStep?: typeof shellStep
}

export function createPages(
  values: HandlerValues,
  services: RenderServices,
  { adapter, submitForm, shellStep }: PageInstallers,
) {
  const {
    siteOf,
    setupContext,
    errorsContext,
    documentContext,
    configsOf,
    answerable,
    pathField,
    originField,
    rewriteOf,
    at,
    redirectResponse,
    noPage,
    matchContext,
    tracingContext,
    serverFunctionContext,
    shownURL,
    render,
    apiErrors,
  } = services
  const { fixedSource, documentTemplates, notFoundTable, prefetchURLs, triggerText, speculation } = pageOptions(values)
  const log = setupContext.log
  const { standaloneContext, errorHeads, checkPayloadSecrets, payloadTag, error } = createRendering(
    values,
    services,
    adapter,
  )
  const { setupApp, createRequestHead, checkSecrets, ignoredWrite, lateSignedCookie, writeDecisions } =
    standaloneContext
  const {
    routes,
    layouts,
    appRoot,
    rootNotFound,
    notFoundHydrate,
    rootId,
    appId,
    keepalive,
    env,
    runtime,
    ssr,
    stream,
    streamTimeout,
    hooks,
    files,
    guardedFiles,
    serverIslands,
    islandDirectives,
    serverFunctions,
    server,
    teleport,
    root,
    spaLoader,
    scripts,
    crossOrigin,
    shells,
    cdnCacheHeader,
    dev,
    devReads,
    adapterName,
    resumes,
    renderPreload,
    baseURL,
    manifest,
    baseMoved,
    baseField,
    minifyBody,
    renderBase,
    hrefOf,
    subresources,
    importMap,
    heldTaps,
    buildId,
    buildIdField,
    deploymentField,
    routesField,
  } = values
  /** A read of a function of `app/` sees the client runtime config on both sides, and the request's signal. */
  const withSignal = <T>(event: HamurEvent, runtimeConfig: T) => {
    const input = inputOf(event)
    return {
      runtimeConfig,
      get signal() {
        return requestOf(input).signal
      },
    }
  }

  const readsContext: ReadsContext = {
    dev,
    get requestContext() {
      return setupContext.requestContext
    },
    log,
    warnedStatic: new Set(),
    devReads,
    readContext: (event) =>
      withSignal(event, runtimeConfigOf(notesOf(event).app ?? ({ config: configsOf(event).app } as AppContext))),
    tracedRead,
  }

  const isolated = renderIsolated.bind(undefined, standaloneContext)
  const readPage: ShellContext["readsOf"] = (...args) => readsOf(readsContext, ...args)
  const shellContext: PageRenderContext["shellContext"] = shellStep && {
    step: shellStep,
    shells,
    baseURL,
    baseMoved,
    streamTimeout,
    dev,
    buildId,
    serverIslands,
    serverStyles: manifest.serverStyles,
    ignoredWrite,
    maskRendered: (event) => maskRendered(errorsContext, event),
    resolveScripts: (event, app, nonce, deferred, pending) =>
      resolveScripts(pageRenderContext, event, app, nonce, deferred, pending),
    layouts,
    readsOf: readPage,
    renderIsolated: isolated,
  }

  const documentHooks = { html: mayRunHook(hooks, "render:html"), stream: hasHook(hooks, "render:stream") }
  watchHooks(hooks, (name) => {
    if (name === "render:html") documentHooks.html = mayRunHook(hooks, name)
    if (name === "render:stream") documentHooks.stream = hasHook(hooks, name)
  })
  const pageRenderContext: PageRenderContext = {
    documentHooks,
    dev,
    scripts,
    ssr,
    stream,
    resumes,
    renderPreload,
    streamTimeout,
    appId,
    rootId,
    root,
    teleport,
    crossOrigin,
    adapter,
    adapterName,
    loadPage: createPageLoader(),
    layouts,
    appRoot,
    rootNotFound,
    notFoundHydrate,
    keepalive,
    islandDirectives,
    spaLoader,
    env,
    runtime,
    files,
    guardedFiles,
    server,
    cdnCacheHeader,
    hooks,
    manifest,
    baseURL,
    renderBase,
    hrefOf,
    importMap,
    subresources,
    fixedSource,
    notFoundTable,
    documentTemplates,
    log,
    get metrics() {
      return setupContext.metrics
    },
    get serverTiming() {
      return setupContext.serverTiming
    },
    shellContext,
    warnedSlots: new Set(),
    warnedSsr: new Set(),
    triggerText,
    heldTaps,
    speculation,
    speculationHashes: {},
    prefetchURLs,
    deploymentField,
    baseField,
    buildIdField,
    routesField,
    pathField,
    originField,
    checkPayloadSecrets,
    minifyBody,
    matchRoute: (url) => matchRoute(matchContext, url),
    findRoute: (url) => findRoute(matchContext, url),
    configsOf,
    siteOf,
    createRequestHead,
    showsError: (head: Head) => errorHeads.get(head)?.(),
    setupApp,
    rewriteOf,
    at,
    sampledTrace,
    answerable,
    redirectResponse,
    readsOf: readPage,
    maskRendered: (event) => maskRendered(errorsContext, event),
    maskedValue: (raw) => maskedValue(errorsContext, raw),
    normalizeError: (raw) => normalizeError(errorsContext, raw),
    callErrorHook: (error, event) => callErrorHook(errorsContext, error, event),
    report: (...args) => report(errorsContext, ...args),
    checkSecrets,
    ignoredWrite,
    lateSignedCookie,
    writeDecisions,
    ruleHeaders,
    documentMode: documentContext.csp ? (event, cached) => documentMode(documentContext, event, cached) : undefined,
    documentContext,
    payloadTag,
    noPage,
    tracedMiddleware: (trace) => tracedMiddleware(tracingContext, trace),
    notFailedByRedirect,
  }

  const formContext: FormContext = {
    dev,
    routes,
    baseURL,
    serverFunctions,
    get metrics() {
      return setupContext.metrics
    },
    serverFunctionContext,
    documentContext,
    apiErrors,
    matchRoute: (url) => matchRoute(matchContext, url),
    at,
    redirectResponse,
    shownURL,
    rendered: (event, page) => rendered(errorsContext, event, page),
    render,
  }

  return {
    error,
    render: pageResponse.bind(undefined, pageRenderContext),
    post: (event: HamurEvent, rule: RouteRule) => post(formContext, event, rule, submitForm),
    redirect: (url: URL, event: HamurEvent, redirect: RedirectPageProps) =>
      redirectPageResponse(standaloneContext, url, event, redirect),
    renderIsolated: isolated,
  }
}
