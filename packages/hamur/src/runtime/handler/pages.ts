import type { AdapterServerEntry } from "../../adapter/types.ts"
import { runtimeConfigOf, type AppContext } from "../../app/app.ts"
import type { Head } from "../../app/head.ts"
import { loadModules, type LazyRoute, type PageModule } from "../../app/routes.ts"
import type { RouteRule } from "../../config/types.ts"
import { inputOf, type HamurEvent } from "../../server/event.ts"
import { keepsImports } from "../../shared/memo-import.ts"
import type { RedirectPageProps } from "../../shared/prerender.ts"
import { requestOf } from "../../shared/request-input.ts"
import { callErrorHook, maskedValue, maskRendered, normalizeError, rendered, report } from "./errors.ts"
import { post, type submitForm, type FormContext } from "./form.ts"
import { findRoute, matchRoute } from "./match.ts"
import { notesOf } from "./notes.ts"
import type { HandlerValues } from "./options.ts"
import { pageOptions } from "./page-options.ts"
import { resolveScripts } from "./page-stream.ts"
import { readsOf, type ReadsContext } from "./reads.ts"
import { pageResponse, type PageServices } from "./render.ts"
import { createRendering, type RenderServices } from "./rendering.ts"
import type { ShellContext, shellStep } from "./shell.ts"
import { redirectPageResponse, renderIsolated } from "./standalone.ts"
import { tracedMiddleware, tracedRead } from "./tracing.ts"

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
  const { setupContext, errorsContext, configsOf, matchContext, tracingContext } = services
  const { fixedSource, documentTemplates, notFoundTable, prefetchURLs, triggerText, speculation } = pageOptions(values)
  const log = setupContext.log
  const { standaloneContext, errorHeads, checkPayloadSecrets, payloadTag, error } = createRendering(
    values,
    services,
    adapter,
  )
  const { setupApp, createRequestHead, checkSecrets, ignoredWrite, lateSignedCookie, writeDecisions } =
    standaloneContext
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
    dev: values.dev,
    get requestContext() {
      return setupContext.requestContext
    },
    log,
    warnedStatic: new Set(),
    devReads: values.devReads,
    readContext: (event) =>
      withSignal(event, runtimeConfigOf(notesOf(event).app ?? ({ config: configsOf(event).app } as AppContext))),
    tracedRead,
  }

  const isolated = renderIsolated.bind(undefined, standaloneContext)
  const readPage: ShellContext["readsOf"] = (...args) => readsOf(readsContext, ...args)
  const shellContext: PageServices["shellContext"] = shellStep && {
    step: shellStep,
    shells: values.shells,
    baseURL: values.baseURL,
    baseMoved: values.baseMoved,
    streamTimeout: values.streamTimeout,
    dev: values.dev,
    buildId: values.buildId,
    serverIslands: values.serverIslands,
    serverStyles: values.manifest.serverStyles,
    ignoredWrite,
    maskRendered: (event) => maskRendered(errorsContext, event),
    resolveScripts: (event, app, nonce, deferred, pending) =>
      resolveScripts(pageServices, event, app, nonce, deferred, pending),
    layouts: values.layouts,
    readsOf: readPage,
    renderIsolated: isolated,
  }

  const pageServices: PageServices = {
    dev: values.dev,
    scripts: values.scripts,
    ssr: values.ssr,
    stream: values.stream,
    resumes: values.resumes,
    renderPreload: values.renderPreload,
    streamTimeout: values.streamTimeout,
    appId: values.appId,
    rootId: values.rootId,
    root: values.root,
    teleport: values.teleport,
    crossOrigin: values.crossOrigin,
    adapter,
    adapterName: values.adapterName,
    loadPage: createPageLoader(),
    layouts: values.layouts,
    appRoot: values.appRoot,
    rootNotFound: values.rootNotFound,
    notFoundHydrate: values.notFoundHydrate,
    keepalive: values.keepalive,
    islandDirectives: values.islandDirectives,
    spaLoader: values.spaLoader,
    env: values.env,
    runtime: values.runtime,
    files: values.files,
    guardedFiles: values.guardedFiles,
    server: values.server,
    cdnCacheHeader: values.cdnCacheHeader,
    hooks: values.hooks,
    manifest: values.manifest,
    baseURL: values.baseURL,
    renderBase: values.renderBase,
    hrefOf: values.hrefOf,
    importMap: values.importMap,
    subresources: values.subresources,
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
    heldTaps: values.heldTaps,
    speculation,
    speculationHashes: {},
    prefetchURLs,
    deploymentField: values.deploymentField,
    baseField: values.baseField,
    buildIdField: values.buildIdField,
    routesField: values.routesField,
    pathField: services.pathField,
    originField: services.originField,
    checkPayloadSecrets,
    minifyBody: values.minifyBody,
    matchRoute: (url) => matchRoute(matchContext, url),
    findRoute: (url) => findRoute(matchContext, url),
    configsOf,
    siteOf: services.siteOf,
    createRequestHead,
    showsError: (head: Head) => errorHeads.get(head)?.(),
    setupApp,
    rewriteOf: services.rewriteOf,
    at: services.at,
    answerable: services.answerable,
    redirectResponse: services.redirectResponse,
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
    documentContext: services.documentContext,
    payloadTag,
    noPage: services.noPage,
    tracedMiddleware: (trace) => tracedMiddleware(tracingContext, trace),
  }

  const formContext: FormContext = {
    dev: values.dev,
    routes: values.routes,
    baseURL: values.baseURL,
    serverFunctions: values.serverFunctions,
    get metrics() {
      return setupContext.metrics
    },
    serverFunctionContext: services.serverFunctionContext,
    documentContext: services.documentContext,
    apiErrors: services.apiErrors,
    matchRoute: (url) => matchRoute(matchContext, url),
    at: services.at,
    redirectResponse: services.redirectResponse,
    shownURL: services.shownURL,
    rendered: (event, page) => rendered(errorsContext, event, page),
    render: services.render,
  }

  return {
    error,
    render: pageResponse.bind(undefined, pageServices),
    post: (event: HamurEvent, rule: RouteRule) => post(formContext, event, rule, submitForm),
    redirect: (url: URL, event: HamurEvent, redirect: RedirectPageProps) =>
      redirectPageResponse(standaloneContext, url, event, redirect),
    renderIsolated: isolated,
  }
}
