import type { Payload, ResolvedRoute } from "../../adapter/types.ts"
import type { AppConfigs, AppContext } from "../../app/app.ts"
import { renderedDocumentComponents } from "../../app/document-names.ts"
import type { HamurError } from "../../app/error.ts"
import { dumpHydration } from "../../app/hydration.ts"
import { onceKeys } from "../../app/once.ts"
import { payloadTypesOf } from "../../app/payload.ts"
import { pluginsRan } from "../../app/plugin.ts"
import type { RouteRule } from "../../config/types.ts"
import { isDraftRequest } from "../../server/draft.ts"
import { type HamurEvent, eventStage } from "../../server/event.ts"
import { scopedApp } from "../../shared/app-id.ts"
import { prerenderFields } from "../../shared/prerender.ts"
import { cachesAnswers } from "../../shared/route-rules.ts"
import { type PayloadTypes, stringify } from "../../shared/serialize.ts"
import type { IndexedManifest } from "../chunk-closure.ts"
import { clientDocumentComponents, islandPageRender, islandPluginsOf } from "./assets.ts"
import type { PageView, PageRequest, LoadedPage } from "./render.ts"
import { requestState } from "./request-state.ts"

export interface PayloadFields {
  resumes: boolean
  configsOf: (event: HamurEvent) => { config: AppConfigs }
  buildIdField: () => Promise<{ buildId?: string }>
  pathField: (event: HamurEvent, stored?: boolean) => { path?: string }
  appId: string
  deploymentField: { deploymentId?: string }
  routesField: (url: URL) => { routes?: unknown[] }
  baseField: { baseURL?: string }
  originField: (event: HamurEvent) => { origin?: string }
}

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

export type PageData = Awaited<ReturnType<typeof pagePayload>>

export async function pagePayload(
  pageContext: PayloadFields,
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
  const { resumes, configsOf, buildIdField, pathField, appId } = pageContext
  eventStage(event).phase = "render"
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
    ...prerenderFields(event.request),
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
  const asked = requestState(event).pageRender
  if (asked) {
    asked.payload = payload
    if (failure && !nothingThrown) asked.error = { value: failure.error }
  }
  if (boundary) payload.boundary = boundary
  if (failedSlots.length) payload.slotErrors = slotErrors
  if (meta.layout !== metaLayout) payload.layout = meta.layout
  return { payload, path, data }
}

export interface PayloadState {
  dev: boolean
  manifest: IndexedManifest
  resumes: boolean
  lateSignedCookie: (url: URL) => (name: string) => void
  writeDecisions: (app: AppContext, event: HamurEvent) => void
  maskedValue: (raw: unknown) => HamurError
}

export function writeDocumentState(
  { manifest, resumes, lateSignedCookie, writeDecisions, maskedValue }: PayloadState,
  event: HamurEvent,
  url: URL,
  app: AppContext,
  payload: Payload,
  data: Record<string, unknown> | undefined,
  mode: "page" | "standalone" | "bare",
) {
  if (mode !== "bare") payload.state = app.state.dump()
  const documents = renderedDocumentComponents(app)
  const clientNames = resumes ? [] : clientDocumentComponents(manifest, documents)
  if (clientNames.length) payload.documentComponents = clientNames
  const signedCookies = app.cookies?.signedValues?.(lateSignedCookie(url)) ?? {}
  if (Object.keys(signedCookies).length) payload.signedCookies = signedCookies
  writeDecisions(app, event)
  if (Object.keys(app.modulePayload).length) payload.modules = app.modulePayload
  if (!data) return { documents, clientNames }
  if (mode === "page") {
    const once = onceKeys(app)
    if (once.length) payload.once = once
  }
  const hydration = dumpHydration(app)
  if (hydration) payload.hydration = hydration
  const asyncData = app.asyncData.dump()
  for (const [key, entry] of Object.entries(asyncData))
    if ("error" in entry) asyncData[key] = { error: maskedValue(entry.error) }
  if (Object.keys(asyncData).length) data.$async = asyncData
  if (app.asyncData.hasDeferred()) data.$deferred = true
  return { documents, clientNames }
}

export function writePayloadState(
  pageContext: PayloadState,
  event: HamurEvent,
  page: LoadedPage,
  app: AppContext,
  { payload, data }: PageData,
) {
  const { url, islandPage } = page
  let islandPlugins: string[] | undefined
  const { dev, manifest } = pageContext
  writeDocumentState(pageContext, event, url, app, payload, data, "page")
  const rendered = islandPage && manifest.islands ? islandPageRender(app) : undefined
  if (rendered && manifest.islands) islandPlugins = islandPluginsOf(manifest.islands, rendered)
  // `hamur dev` has no island plugin table: an island page runs each plugin the server ran, with all module data.
  else if (islandPage && dev) islandPlugins = pluginsRan(app).flatMap(({ file }) => (file === undefined ? [] : [file]))
  return islandPlugins
}
