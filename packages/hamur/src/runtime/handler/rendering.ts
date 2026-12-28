import type { AdapterServerEntry } from "../../adapter/types.ts"
import { createAppContext, type AppContext } from "../../app/app.ts"
import { createAsyncData } from "../../app/async-data.ts"
import type { HamurError } from "../../app/error.ts"
import { siteHeadInput } from "../../app/head-defaults.ts"
import { createHead, fixedHead, type Head, type HeadInput } from "../../app/head.ts"
import { runAppPlugins } from "../../app/plugin.ts"
import { startPreviewMode } from "../../app/preview.ts"
import { isRedirect } from "../../app/redirect.ts"
import { beginServerIslands } from "../../app/server-island.ts"
import { createState } from "../../app/state.ts"
import { payloadDecisions } from "../../server/authz/expose.ts"
import { useRuntimeConfig } from "../../server/config.ts"
import { isDraftRequest } from "../../server/draft.ts"
import type { HamurEvent } from "../../server/event.ts"
import { createFetch } from "../../server/fetch.ts"
import { taintCheck } from "../../server/taint.ts"
import type { AuthzDecisions } from "../../shared/authz.ts"
import { diagnostic } from "../../shared/diagnostic-link.ts"
import { HAMUR_W2012 } from "../../shared/diagnostics/server/HAMUR_W2012.ts"
import { HAMUR_W2013 } from "../../shared/diagnostics/server/HAMUR_W2013.ts"
import { createPayloadSecretCheck } from "../../shared/payload-secrets.ts"
import { addServerIslands, isPrerender, sharedPrerenderRun } from "../../shared/prerender.ts"
import type { DeferredWrite } from "../../shared/serialize.ts"
import type { SiteConfig } from "../../shared/site.ts"
import { createServerCookieJar } from "../cookie.ts"
import { payloadScript } from "../document.ts"
import { sealServerIslandProps } from "../server-islands.ts"
import type { DocumentContext } from "./document.ts"
import type { ErrorPageContext } from "./error-page.ts"
import { maskedValue, maskRendered, report, type ErrorsContext } from "./errors.ts"
import type { FormContext } from "./form.ts"
import type { MatchContext } from "./match.ts"
import type { HandlerValues } from "./options.ts"
import { documentMode } from "./page-document.ts"
import type { PageServices } from "./render.ts"
import { requestState } from "./request-state.ts"
import type { ServerFunctionContext } from "./server-function.ts"
import type { SetupContext } from "./setup.ts"
import { standaloneResponse, type StandaloneContext } from "./standalone.ts"
import type { TracingContext } from "./tracing.ts"

import "../../app/head-noindex.ts"
export interface RenderServices extends Pick<
  PageServices,
  "answerable" | "pathField" | "originField" | "siteOf" | "rewriteOf" | "redirectResponse" | "noPage"
> {
  configsOf(event: HamurEvent): HandlerValues["baseConfigs"]
  noteAbort(event: HamurEvent): void
  requestFetch(event: HamurEvent): ReturnType<typeof createFetch>
  setupContext: SetupContext
  documentContext: DocumentContext
  errorsContext: ErrorsContext
  matchContext: MatchContext
  tracingContext: TracingContext
  serverFunctionContext: ServerFunctionContext
  shownURL(event: HamurEvent, url: URL): URL
  render: FormContext["render"]
  apiErrors: WeakSet<object>
}

export function createRendering(values: HandlerValues, services: RenderServices, adapter: AdapterServerEntry) {
  const log = services.setupContext.log
  const configHead = fixedHead(values.configHead)
  const errorHeads = new WeakMap<Head, () => void>()
  const siteHeads = new WeakMap<SiteConfig, HeadInput | undefined>()
  /** A site without `url` gives every page the same defaults, so its entry is one fixed object. */
  const siteHeadOf = (site: SiteConfig, url: URL, error: boolean): HeadInput | undefined => {
    const fixed = site.url === undefined
    if (fixed && siteHeads.has(site)) return siteHeads.get(site)
    const input = siteHeadInput(site, {
      baseURL: values.baseURL,
      trailingSlash: values.trailingSlash,
      pathname: url.pathname,
      search: url.search,
      error,
    })
    if (!fixed) return input
    siteHeads.set(site, input && fixedHead(input))
    return input
  }
  const createRequestHead = (
    site: SiteConfig | undefined,
    nonce?: string,
    error?: HamurError,
    url?: URL,
    noindex?: boolean,
  ) => {
    const manager = createHead({ nonce, subresource: values.headSubresource, site, baseURL: values.baseURL, noindex })
    const siteHead = site && url && siteHeadOf(site, url, error !== undefined)
    if (siteHead) {
      const entry = manager.push(siteHead, { layer: "base" })
      if (!error) errorHeads.set(manager, () => entry.patch(siteHeadOf(site, url, true)!))
    }
    if (error) manager.push({ title: `${error.status} ${error.message}` }, { layer: "base" })
    manager.push(configHead, { layer: "config" })
    return manager
  }

  /** One app context per request; the plugins run before middleware. */
  async function setupApp(
    event: HamurEvent,
    head: Head = createRequestHead(services.siteOf(event)),
  ): Promise<AppContext> {
    const mask = maskRendered(services.errorsContext, event)
    const asyncData = createAsyncData({
      ssr: true,
      mask,
      redirect: (target) => services.answerable(target, event, new URL(event.request.url)),
      shared: (key, run) => sharedPrerenderRun(event, key, run),
    })
    const cookies = createServerCookieJar(event)
    await cookies.prepare?.()
    const config = services.configsOf(event).app
    services.noteAbort(event)

    const app = createAppContext({
      state: createState(),
      config,
      cookies,
      fetch: services.requestFetch(event),
      event,
      asyncData,
      head,
    })
    app.maskError = mask
    if (isDraftRequest(event)) startPreviewMode(app, true)
    requestState(event).app = app
    if (values.serverIslands.size) {
      const prerendered = isPrerender(event.request)
      beginServerIslands(app, {
        names: serverIslandNames,
        seal: async (name, text) => sealServerIslandProps(name, await values.buildId, text),
        ...(prerendered ? { onRender: (name: string) => addServerIslands(event.request, [name]) } : {}),
      })
    }

    try {
      await runAppPlugins(values.appPlugins, app)
    } catch (error) {
      if (isRedirect(error)) await cookies.flush?.()
      throw error
    }
    return app
  }
  const serverIslandNames: ReadonlySet<string> = new Set(values.serverIslands.keys())

  /** `payloadScript`, and in dev a warning for each private runtime config value its text holds. */
  const checkPayloadSecrets = values.dev ? createPayloadSecretCheck((message) => log.hamur.warn(message)) : undefined
  const checkSecrets = (event: HamurEvent, url: URL, text: string) => {
    if (!checkPayloadSecrets) return
    const resolved = useRuntimeConfig(event)
    checkPayloadSecrets(url.pathname, text, resolved)
  }
  const payloadTag = (
    event: HamurEvent,
    url: URL,
    payload: unknown,
    nonce: string | undefined,
    app?: AppContext,
    script = payloadScript,
    deferred?: DeferredWrite,
  ) => {
    const tag = script(payload, nonce, app, taintCheck(event, values.dev), deferred, values.appId)
    checkSecrets(event, url, tag)
    return tag
  }

  /** A signed cookie a streamed component reads after the payload was made is not in it. */
  const lateSignedCookie = (url: URL) => (name: string) => {
    if (values.dev) log.hamur.warn(diagnostic(HAMUR_W2012, { name: JSON.stringify(name), path: url.pathname }))
  }

  /** What a component's `setResponseStatus` or `useResponseHeader().set` after the document's headers are final does. */
  const ignoredWrite = (url: URL) => (message: string) => {
    if (values.dev) log.hamur.warn(diagnostic(HAMUR_W2013, { message, path: url.pathname }))
  }

  /** The decisions made so far as `app.modulePayload.authz`; none without a request context, where the render's `can` answered `false`. */
  function writeDecisions(app: AppContext, event: HamurEvent): void {
    const found = services.setupContext.requestContext && payloadDecisions(event)
    const written = app.modulePayload.authz as AuthzDecisions | undefined
    if (found && (!written || written.principal === found.principal)) app.modulePayload.authz = found
  }

  const standaloneContext: StandaloneContext = {
    maskedValue: (raw) => maskedValue(services.errorsContext, raw),
    streamTimeout: values.streamTimeout,
    maskRendered: (event) => maskRendered(services.errorsContext, event),
    scripts: values.scripts,
    heldTaps: values.heldTaps,
    resumes: values.resumes,
    dev: values.dev,
    appId: values.appId,
    env: values.env,
    manifest: values.manifest,
    redirectPage: values.redirectPage,
    importMap: values.importMap,
    subresources: values.subresources,
    deploymentField: values.deploymentField,
    baseField: values.baseField,
    hooks: values.hooks,
    adapter,
    adapterName: values.adapterName,
    islandDirectives: values.islandDirectives,
    checkSecrets,
    renderBase: values.renderBase,
    hrefOf: values.hrefOf,
    configsOf: services.configsOf,
    buildIdField: values.buildIdField,
    routesField: values.routesField,
    pathField: services.pathField,
    originField: services.originField,
    siteOf: services.siteOf,
    createRequestHead,
    setupApp,
    report: (...args) => report(services.errorsContext, ...args),
    documentMode: (event, cached) => documentMode(services.documentContext, event, cached),
    documentContext: services.documentContext,
    minifyBody: values.minifyBody,
    payloadTag,
    lateSignedCookie,
    ignoredWrite,
    writeDecisions,
  }

  return {
    standaloneContext,
    errorHeads,
    payloadTag,
    checkPayloadSecrets,
    error: (...args: Parameters<ErrorPageContext["standaloneResponse"]>) =>
      standaloneResponse(standaloneContext, ...args),
  }
}
