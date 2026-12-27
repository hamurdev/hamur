import type { Payload, ResolvedRoute } from "../../adapter/types.ts"
import { slotEntryNames, type LazyRoute, ROOT_NOT_FOUND_ID } from "../../app/routes.ts"
import type { HamurEvent } from "../../server/event.ts"
import { addIslandKeys } from "../../shared/prerender.ts"
import { preloadPageScripts } from "../../app/head.ts"
import { renderedDocumentComponents } from "../../app/document-names.ts"
import type { PageRenderContext, LoadedPage, StartedPage, PageErrors, RenderedPage } from "./render.ts"
import type { Manifest } from "../../build/context.ts"
import { chunkClosure, positionsOf } from "../chunk-closure.ts"
import { chunkPrefix } from "../../shared/app-id.ts"
import {
  CHUNK_GRAPH_CHUNK,
  ISLAND_APP_CHUNK,
  ISLAND_PLUGINS_CHUNK,
  ISLANDS_START_CHUNK,
  LIBRARY_CHUNKS,
  WAITING_CHUNK,
} from "../../app/island-keys.ts"
import { renderedIslands } from "../../app/island.ts"
import { renderedServerIslands } from "../../app/server-island.ts"
import type { AppContext } from "../../app/app.ts"
import type { WaitingChunks } from "../chunk-table.ts"
import { assetTags, entryScript, modulePreloads, stylePreloads, importMapText, type Subresources } from "../document.ts"
import { pluginsRan, type RanPlugin } from "../../app/plugin.ts"

/**
 * The files a page's start imports: the app modules, the client plugins and the JS of each record its route chain, layout and slots
 * show. `lost`: the URL matches no page, so the not-found component in the `Outlet` of the chain's last route, or the root one, shows
 * too. `slots`: what the slots render.
 */
export function routeRoots(
  manifest: Manifest,
  chain: LazyRoute[],
  layout?: string,
  lost = false,
  slots: string[] = [],
): { roots: string[]; css: string[]; layoutCss: number } {
  const shown = lost
    ? [chain.length ? manifest.outletNotFound?.[chain.at(-1)!.name] : manifest.notFound?.[ROOT_NOT_FOUND_ID]]
    : []
  const around = [...(manifest.root ? [manifest.root] : []), ...(layout ? [manifest.layouts?.[layout]] : [])]
  const entries = [
    ...around,
    ...[...chain.map((route) => route.name), ...slots].flatMap((name) => [
      manifest.routes[name],
      manifest.boundaries?.[name],
      manifest.notFound?.[name],
      manifest.templates?.[name],
      manifest.folderConfig?.[name],
      manifest.pending?.[name],
    ]),
    ...shown,
  ]
  return {
    roots: [
      ...(manifest.app?.js ?? []),
      ...(manifest.plugins?.js ?? []),
      ...entries.flatMap((entry) => entry?.js ?? []),
    ],
    css: entries.flatMap((entry) => entry?.css ?? []),
    layoutCss: around.flatMap((entry) => entry?.css ?? []).length,
  }
}

/** The assets of the components a page's documents took from files. */
export interface DocumentComponentAssets {
  js: string[]
  css: string[]
}

/** The own entry of `name`, which may be `constructor`. */
const documentEntry = ({ documentComponents = {} }: Manifest, name: string): DocumentComponentAssets | undefined =>
  Object.hasOwn(documentComponents, name) ? documentComponents[name] : undefined

export const documentComponentAssets = (
  manifest: Manifest,
  names: readonly string[],
  scripts: boolean,
): DocumentComponentAssets => {
  const found = names.flatMap((name) => documentEntry(manifest, name) ?? [])
  return { js: scripts ? found.flatMap(({ js }) => js) : [], css: found.flatMap(({ css }) => css) }
}

/** Those of `names` the browser can load: each whose chunk the client build holds, and every one in dev and with a single client bundle. */
export const clientDocumentComponents = (manifest: Manifest, names: readonly string[]): string[] =>
  manifest.documentComponents ? names.filter((name) => documentEntry(manifest, name)?.js.length) : [...names]

/** A page's stylesheet preloads, for before the import map, and its asset tags. */
interface RouteTags {
  styles: string[]
  assets: string[]
  /** The scripts the document preloads, and `modulePreloads` of them. */
  modules: string[]
  preloads: string
  entry: string
  register: string
  islandEntry: string
}

interface PolicyAssets {
  integrity: string[]
  policies?: Map<string, string>
}

/** Owned by one layout and outlet in one handler. A render that adds files has no shared variants. */
interface AssetVariants {
  client?: RouteTags
  bare?: RouteTags
  islands?: RouteTags
  sources?: Map<number, PolicyAssets>
}

export interface PolicySources {
  entry: string
  js: string[]
  variants?: AssetVariants
}

/** A page's asset tags depend only on its route chain, layout and rendered islands unless they carry the request's nonce. */
export function routeAssetTags(
  context: { manifest: Manifest; importMap: string; subresources: Subresources },
  selected: RouteAssets,
  nonce: string | undefined,
  bare: boolean,
  islands?: ReturnType<typeof islandAssets>,
  islandPage = false,
): RouteTags {
  const variants = nonce || islands ? undefined : selected.variants
  const key = islandPage ? "islands" : bare ? "bare" : "client"
  if (variants?.[key]) return variants[key]
  const { manifest, importMap, subresources } = context
  const assets = {
    ...selected,
    islandCss: islands?.css ?? [],
    ...(islandPage ? { held: manifest.islands?.held } : { keepIslandCss: true }),
  }
  const modules = bare ? [] : [assets.entry, ...assets.js]
  if (islands) modules.push(islands.entry, ...islands.js)
  const tags = {
    styles: importMap ? stylePreloads(assets, nonce, subresources) : [],
    assets: assetTags(assets, nonce, subresources),
    modules,
    preloads: modulePreloads(modules, nonce, subresources),
    entry: bare ? "" : entryScript(manifest.entry, nonce, subresources),
    islandEntry: islands?.entry ? entryScript(islands.entry, nonce, subresources) : "",
    register: entryScript(manifest.registerSW ?? "", nonce, subresources),
  }
  if (variants) variants[key] = tags
  return tags
}

export type RouteAssets = ReturnType<typeof collectAssets>

/** The two outlets of a fixed chain and layout. Slots and document components are selected by each render. */
export function planAssets(manifest: Manifest, chain: LazyRoute[], layout: string | undefined, appId: string) {
  let page: RouteAssets | undefined
  let missing: RouteAssets | undefined
  return (lost: boolean, slots: string[], components?: DocumentComponentAssets): RouteAssets => {
    const base = slots.length
      ? collectAssets(manifest, chain, layout, lost, slots, appId)
      : lost
        ? (missing ??= collectAssets(manifest, chain, layout, true, [], appId))
        : (page ??= collectAssets(manifest, chain, layout, false, [], appId))
    if (!components) return base
    const js = components.js.length ? [...new Set([...base.js, ...chunkClosure(manifest, components.js)])] : base.js
    return { ...base, variants: undefined, js, componentCss: components.css }
  }
}

function collectAssets(
  manifest: Manifest,
  chain: LazyRoute[],
  layout: string | undefined,
  lost: boolean,
  slots: string[],
  appId: string,
) {
  const { roots, css, layoutCss } = routeRoots(manifest, chain, layout, lost, slots)
  let table: Record<string, string> | undefined | null = null
  return {
    variants: slots.length ? undefined : ({} as AssetVariants),
    entry: manifest.entry,
    roots,
    chunks() {
      if (table === null) table = chunkTable(manifest, roots, [], appId)
      return table
    },
    js: chunkClosure(manifest, roots),
    css: manifest.css,
    routeCss: css,
    layoutCss,
    componentCss: [] as string[],
  }
}

/** What an island page's render showed the server, from which it chooses the page's island plugins. */
export interface IslandPageRender {
  /** The chunk keys of the islands it rendered (`renderedIslands`), the `on="only"` and lazy ones included. */
  keys: readonly string[]
  /** The library of each `on="only"` island. */
  only: readonly string[]
  /** An island's own render resolved a `Link`. */
  linked: boolean
  /** The page holds a server island, whose answer brings islands the page cannot know. */
  serverIslands: boolean
  /** The plugins the server ran on the page's app (`pluginsRan`), whose `dependsOn` adds the plugins they name. */
  ran?: readonly RanPlugin[]
}

/** What the island page `app` rendered, for `islandPluginsOf`; `undefined` on any other page. */
export function islandPageRender(app: AppContext): IslandPageRender | undefined {
  const islands = renderedIslands(app)
  if (!islands) return undefined
  return {
    keys: islands.keys,
    only: islands.only,
    linked: islands.linked,
    serverIslands: renderedServerIslands(app).length > 0,
    ran: pluginsRan(app),
  }
}

/**
 * The page's island plugins, by `file` in `#hamur/plugins` order: each client plugin registered without `islands`; each whose
 * `keys` holds an island the page rendered; each with `links` when an island rendered a `Link`, or the page holds an `on="only"`
 * island of a library that reads the islands' app; each with `keys` or `links` when the page holds a server island; and each a
 * listed plugin the server ran names in `dependsOn`.
 */
export function islandPluginsOf(islands: NonNullable<Manifest["islands"]>, page: IslandPageRender): string[] {
  const table = islands.plugins ?? []
  if (!table.length) return []
  const unseen = page.only.some((library) => islands.appLibraries.includes(library))
  const listed = new Set(
    table
      .filter(
        ({ keys, links }) =>
          !keys ||
          keys.some((key) => page.keys.includes(key)) ||
          (links && (page.linked || unseen)) ||
          (page.serverIslands && (keys.length > 0 || links)),
      )
      .map(({ file }) => file),
  )
  const known = new Set(table.map(({ file }) => file))
  const ran = page.ran ?? []
  for (let added = true; added;) {
    added = false
    for (const plugin of ran) {
      if (plugin.file === undefined || !listed.has(plugin.file)) continue
      for (const other of ran)
        if (
          other.file !== undefined &&
          !listed.has(other.file) &&
          known.has(other.file) &&
          plugin.dependsOn.includes(other.name)
        ) {
          listed.add(other.file)
          added = true
        }
    }
  }
  return table.filter(({ file }) => listed.has(file)).map(({ file }) => file)
}

/** The `app.modulePayload` keys of the island plugins `plugins` names, which an island page's payload carries beside `authz`. */
export function islandPayloadKeys(islands: NonNullable<Manifest["islands"]>, plugins: readonly string[]): string[] {
  return [
    ...new Set((islands.plugins ?? []).filter(({ file }) => plugins.includes(file)).flatMap(({ payload }) => payload)),
  ]
}

/** The chunks of the island plugins `plugins` names, which the islands runtime imports at start. */
export const islandPluginJs = (islands: NonNullable<Manifest["islands"]>, plugins: readonly string[]): string[] =>
  (islands.plugins ?? []).filter(({ file }) => plugins.includes(file)).flatMap(({ js }) => js)

/**
 * The islands runtime, the chunks of the page's island plugins (`plugins`), and the chunks an island page rendered, by chunk
 * key; the JS of a `lazy` key waits for its directive, with what preloads its imports then (`island-waiting`) ahead, and the islands' app (`island-app`) is preloaded when the page lists an
 * island plugin, with what runs them (`island-plugins`), or beside an island that starts at load whose library reads it (`islands.appLibraries`).
 */
export function islandAssets(
  manifest: Manifest,
  islands: NonNullable<Manifest["islands"]>,
  keys: string[],
  lazy: string[],
  plugins: readonly string[] = [],
) {
  const chunks = keys.flatMap((key) => islands.chunks[key] ?? [])
  const eagerKeys = keys.filter((key) => !lazy.includes(key))
  const readsApp =
    plugins.length > 0 ||
    eagerKeys.some(
      (key) => key.startsWith(LIBRARY_CHUNKS) && islands.appLibraries.includes(key.slice(LIBRARY_CHUNKS.length)),
    )
  const eager = [
    ...eagerKeys,
    ...(readsApp ? [ISLAND_APP_CHUNK] : []),
    ...(plugins.length ? [ISLAND_PLUGINS_CHUNK] : []),
    ...(lazy.length ? [WAITING_CHUNK] : []),
  ].flatMap((key) => islands.chunks[key] ?? [])
  const { runtime = "" } = islands
  return {
    entry: runtime,
    js: chunkClosure(manifest, [
      runtime,
      ...islands.js,
      ...islandPluginJs(islands, plugins),
      ...eager.flatMap((chunk) => chunk.js),
    ]).filter((url) => url !== runtime),
    css: chunks.flatMap((chunk) => chunk.css),
  }
}

/**
 * A page's chunk table: the specifier of each of `urls` that has a chunk key, then of the chunk of each of `islandKeys`, and the URL of
 * its file; a specifier the import map names is left out. `undefined` when none is left.
 */
export function chunkTable(
  manifest: Manifest,
  urls: readonly string[],
  islandKeys: readonly string[],
  appId: string,
): Record<string, string> | undefined {
  const prefix = chunkPrefix(appId)
  const mapped = manifest.importMap ?? {}
  const table: Record<string, string> = {}
  const add = (key: string, url: string | undefined) => {
    const specifier = `${prefix}${key}`
    if (key && url && !Object.hasOwn(mapped, specifier)) table[specifier] ??= url
  }
  const { chunks } = manifest
  const positions = chunks && positionsOf(chunks)
  for (const url of urls) {
    const at = positions?.get(url)
    if (at !== undefined) add(chunks!.keys[at] ?? "", url)
  }
  for (const key of islandKeys) add(key, manifest.islands?.chunks[key]?.js[0])
  return Object.keys(table).length ? table : undefined
}

const mappedURLs = new WeakMap<Manifest, ReadonlySet<string>>()

/** The URLs the import map gives. */
function mappedOf(manifest: Manifest): ReadonlySet<string> {
  let urls = mappedURLs.get(manifest)
  if (!urls) mappedURLs.set(manifest, (urls = new Set(Object.values(manifest.importMap ?? {}))))
  return urls
}

/**
 * The `waiting` member of a page's payload: what each of `lazy`, the chunk keys that wait for a directive, imports statically beyond
 * `loaded`, the files the page's start loads; on an island page also the islands' app, when one of their libraries reads it, and the
 * module that reads the chunk graph, when one of them has `import()`s. `undefined` when there is nothing to tell.
 */
export function waitingOf(
  manifest: Manifest,
  lazy: readonly string[],
  loaded: readonly string[],
  hydrated: boolean,
  crossOrigin?: Subresources["crossOrigin"],
): WaitingChunks | undefined {
  const { chunks, islands } = manifest
  if (!lazy.length || !chunks || !islands) return undefined
  const positions = positionsOf(chunks)
  const loading = new Set(chunks.loads)
  const held = new Set(loaded)
  const mapped = mappedOf(manifest)
  const at = new Map<string, number>()
  const of: Record<string, number[]> = {}
  const loads: Record<string, string[]> = {}
  const add = (key: string) => {
    const file = islands.chunks[key]?.js[0]
    if (file === undefined || held.has(file)) return
    const own: number[] = []
    const parts: string[] = []
    for (const url of chunkClosure(manifest, [file])) {
      const position = positions.get(url)
      const name = position === undefined ? "" : chunks.keys[position]!
      if (!name || held.has(url)) continue
      if (loading.has(position!)) parts.push(name)
      if (url === file) continue
      const named = mapped.has(url) ? name : url
      if (!at.has(named)) at.set(named, at.size)
      own.push(at.get(named)!)
    }
    if (own.length) of[key] = own
    if (parts.length) loads[key] = parts
  }
  for (const key of lazy) add(key)
  if (!hydrated) {
    if (islands.appLibraries.some((library) => lazy.includes(`${LIBRARY_CHUNKS}${library}`))) add(ISLAND_APP_CHUNK)
    if (Object.keys(loads).length) add(CHUNK_GRAPH_CHUNK)
  }
  const reads = Object.keys(loads).length > 0
  if (!at.size && !reads) return undefined
  return { keys: [...at.keys()], of, ...(reads ? { loads } : {}), ...(crossOrigin ? { crossOrigin } : {}) }
}

/** The island keys of the chunk table of a page that rendered the islands `keys`: those, `islands-runtime` on a fully hydrated page and `chunk-graph` on an island page, `island-app`, `island-plugins` when the page lists `plugins`, `island-waiting` when a key is `lazy`, and `swap`. */
export const tableIslandKeys = (
  keys: readonly string[],
  hydrated: boolean,
  plugins: readonly string[] = [],
  lazy: readonly string[] = [],
): string[] => [
  ...keys,
  ...(hydrated ? [FOREIGN_RUNTIME] : [CHUNK_GRAPH_CHUNK]),
  ISLAND_APP_CHUNK,
  ...(plugins.length ? [ISLAND_PLUGINS_CHUNK] : []),
  ...(lazy.length ? [WAITING_CHUNK] : []),
  "swap",
]

/**
 * The islands runtime of a fully hydrated page, `islands-runtime`, and the chunks of the foreign islands it rendered: preloads only, as
 * the page's own entry runs. With `waits`, on a page whose entry waits for an event, `entry` is the script that starts the islands.
 */
export function foreignIslandAssets(
  manifest: Manifest,
  islands: NonNullable<Manifest["islands"]>,
  keys: string[],
  lazy: string[],
  waits = false,
) {
  const runtime = islands.chunks[FOREIGN_RUNTIME]
  const start = waits ? (islands.chunks[ISLANDS_START_CHUNK]?.js ?? []) : []
  const eager = keys.filter((key) => !lazy.includes(key)).flatMap((key) => islands.chunks[key] ?? [])
  return {
    entry: start[0] ?? "",
    js: chunkClosure(manifest, [...start, ...(runtime?.js ?? []), ...eager.flatMap((chunk) => chunk.js)]),
    css: keys.flatMap((key) => islands.chunks[key]?.css ?? []),
  }
}

const FOREIGN_RUNTIME = "islands-runtime"

/** An island page's `modules`: `authz` and the keys its island plugins read, the rest of the module data staying on the server. */
export function islandModules(
  modulePayload: Record<string, unknown> | undefined,
  keys: readonly string[],
): { modules?: Record<string, unknown> } {
  const modules: Record<string, unknown> = {}
  for (const key of ["authz", ...keys]) if (modulePayload && key in modulePayload) modules[key] = modulePayload[key]
  return Object.keys(modules).length ? { modules } : {}
}

/** The route every island reads, on the server and in the browser: `meta` and `matched` stay on the server and the server never sees the hash. */
export const islandRoute = ({ name, path, fullPath, params, query, search }: ResolvedRoute): ResolvedRoute =>
  ({ name, path, fullPath, params, query, search, hash: "", meta: {}, matched: [] }) as ResolvedRoute

export interface Registration {
  /** The registration script's file and the chunks it imports, its imports first. */
  files: string[]
  /** The import map of those chunks alone, `""` when it imports none: the whole map a page with scripts has, for a page that ships only this script. */
  importMapSource: string
  importMapHash?: Promise<string>
}

const registrations = new WeakMap<Manifest, Registration>()

/** The registration script of the service worker, `undefined` when the build has none. */
export function registrationOf(manifest: Manifest): Registration | undefined {
  const script = manifest.registerSW
  if (!script) return undefined
  let found = registrations.get(manifest)
  if (!found) {
    const files = chunkClosure(manifest, [script])
    const loaded = new Set(files)
    const imports = Object.entries(manifest.importMap ?? {}).filter(([, url]) => loaded.has(url))
    const integrity = files.flatMap((url) => {
      const digest = manifest.integrity?.[url]
      return digest ? [[url, digest] as const] : []
    })
    registrations.set(
      manifest,
      (found = {
        files,
        importMapSource: importMapText(Object.fromEntries(imports), Object.fromEntries(integrity)),
      }),
    )
  }
  return found
}

export type PageAssets = ReturnType<typeof pageAssets>

export function pageAssets(
  pageContext: PageRenderContext,
  event: HamurEvent,
  page: LoadedPage,
  started: StartedPage,
  errors: PageErrors,
  payload: Payload,
  rendered: RenderedPage,
) {
  const { match, islandPage, serverRendered } = page
  const { app, requestHead } = started
  const { outlet } = errors
  const { islandPlugins } = rendered
  const { bare, foreign } = rendered.mode
  const { dev, manifest, resumes, appId, triggerText, subresources } = pageContext
  const renderedHead = requestHead.render()
  const resumed = resumes && serverRendered && payload.dataOnly === undefined
  const documentHead = bare || islandPage || resumed ? renderedHead : preloadPageScripts(renderedHead)
  const slotAssets = match.slots ? slotEntryNames(match) : []
  const islands = islandPage && app ? renderedIslands(app) : undefined
  const foreignRendered = foreign && app ? renderedIslands(app) : undefined
  const holdsIslands =
    app && islands !== undefined && (islands.keys.length > 0 || renderedServerIslands(app).length > 0)
  // `hamur dev` has no island chunks: its client entry starts the islands from the payload and imports their modules itself.
  const shipped = !holdsIslands
    ? undefined
    : manifest.islands
      ? islandAssets(manifest, manifest.islands, islands.keys, islands.lazy, islandPlugins)
      : dev
        ? { entry: "", js: [], css: [] }
        : undefined
  const islandChunks =
    shipped && islands && manifest.islands
      ? chunkTable(
          manifest,
          islandPluginJs(manifest.islands, islandPlugins ?? []),
          tableIslandKeys(islands.keys, false, islandPlugins, islands.lazy),
          appId,
        )
      : undefined
  const unscripted = bare || (islandPage !== undefined && !shipped)
  if (foreignRendered?.keys.length && !unscripted)
    addIslandKeys(
      event.request,
      foreignRendered.keys.filter((key) => !foreignRendered.lazy.includes(key)),
    )
  const triggered =
    triggerText &&
    serverRendered &&
    !unscripted &&
    islandPage === undefined &&
    payload.dataOnly === undefined &&
    app?.asyncData.redirected() === undefined
      ? triggerText
      : ""
  const foreignAssets =
    foreignRendered?.keys.length && manifest.islands
      ? foreignIslandAssets(manifest, manifest.islands, foreignRendered.keys, foreignRendered.lazy, triggered !== "")
      : undefined
  const documentNames = renderedDocumentComponents(app)
  const components = documentNames.length
    ? documentComponentAssets(manifest, documentNames, !resumed && !unscripted && islandPage === undefined)
    : undefined
  const selected = started.assets(outlet, slotAssets, components)
  const pageChunks =
    unscripted || islandPage !== undefined
      ? undefined
      : dev || components || foreignRendered?.keys.length
        ? chunkTable(
            manifest,
            [...selected.roots, ...(components?.js ?? [])],
            foreignRendered?.keys.length ? tableIslandKeys(foreignRendered.keys, true) : [],
            appId,
          )
        : selected.chunks()
  const waiting = unscripted
    ? undefined
    : shipped && islands
      ? waitingOf(manifest, islands.lazy, [shipped.entry, ...shipped.js], false, subresources.crossOrigin)
      : foreignAssets && foreignRendered
        ? waitingOf(
            manifest,
            foreignRendered.lazy,
            [...foreignAssets.js, ...(triggered ? [] : selected.js)],
            true,
            subresources.crossOrigin,
          )
        : undefined
  return {
    documentHead,
    islands,
    foreignRendered,
    shipped,
    islandChunks,
    unscripted,
    triggered,
    foreignAssets,
    selected,
    pageChunks,
    waiting,
  }
}
