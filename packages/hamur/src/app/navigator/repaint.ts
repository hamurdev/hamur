import type { NavigatorHost } from "./index.ts"
import type { Payload, ResolvedRoute } from "../../adapter/types.ts"
import type { Head } from "../head.ts"
import type { Attempt } from "./types.ts"
import type { Covering, LoadedSlot, PageModule, ResolvedLayout } from "../routes.ts"

/** An on-screen tree finished after a newer run started but before it painted. */
type Painted = "shown" | "onScreen" | "overtaken" | "failed"

/** Only the update that still owns the screen may replace it with an error page. */
export function paint(
  host: NavigatorHost,
  url: URL,
  stale: () => boolean,
  update: () => void | Promise<void>,
  record?: Attempt,
  report?: (error: unknown, deliberate: boolean) => void,
  reload = () => host.loadDocument(url.href),
): Painted | Promise<Painted> {
  const { state } = host
  const reportError = (error: unknown, deliberate = false) => {
    host.appError(error, "render")
    if (!deliberate) host.logRenderFailure(error)
  }
  const fail = (error: unknown): Painted => {
    const deliberate = error === state.shownDuringUpdate
    state.shownDuringUpdate = undefined
    if (record) record.error = host.toPageError(error)
    if (report) report(error, deliberate)
    else {
      reportError(error, deliberate)
      if (stale()) return "failed"
    }
    if (!host.showErrorPage(error, url)) reload()
    return "failed"
  }
  state.shownDuringUpdate = undefined
  let pending
  try {
    pending = update()
  } catch (error) {
    return fail(error)
  }
  // A library's boundary can catch the throw from showError during the update.
  if (state.shownDuringUpdate) {
    pending?.catch(host.noop)
    return fail(state.shownDuringUpdate)
  }
  if (!pending) return "shown"
  const { renders } = state
  const replaced = () => state.destroyed || state.renders !== renders
  return pending.then(
    () => (replaced() ? "overtaken" : stale() ? "onScreen" : "shown"),
    (error: unknown) => {
      if (!replaced()) return report && stale() ? "failed" : fail(error)
      if (!stale()) reportError(error)
      return "overtaken"
    },
  )
}

export function createRepaint(parent: NavigatorHost) {
  const {
    app,
    layouts,
    appRoot,
    updateContext,
    loadErrorPage,
    startURL,
    pageURL,
    matchPath,
    loadModules,
    syncHead,
    outlets,
    runUpdate,
    showErrorPage,
    navigationError,
    logShownError,
    setRouteHeads,
    toPageError,
    appRootOf,
    loadAppRoot,
    startBoundaries,
    loadLayout,
    loadSlots,
    loadTemplates,
    metaHeads,
    renderTree,
    resolveSearch,
    toResolvedRoute,
    state,
  } = parent
  /** The rebuild of the resumed page's route every caller of `resumeShown` awaits; `undefined` in it when no route was rebuilt. */
  let resuming: Promise<{ shown: ResolvedRoute; route: ResolvedRoute } | undefined> | undefined

  /** Loads the resumed page's modules and the error page, then sets the route, hook chain and route heads a hydrating start would have set; `record`'s `from` becomes that route. */
  async function resumeShown(record?: Attempt): Promise<void> {
    if (!state.resumePending) return
    resuming ??= rebuildShown().catch((error: unknown) => {
      resuming = undefined
      throw error
    })
    const rebuilt = await resuming
    if (rebuilt && record && record.from === rebuilt.shown) {
      record.from = rebuilt.route
      record.nav.from = rebuilt.route
    }
  }
  async function rebuildShown(): Promise<{ shown: ResolvedRoute; route: ResolvedRoute } | undefined> {
    const chain = state.resumedChain
    const [modules, page] = await Promise.all([chain ? loadModules(chain.records) : [], loadErrorPage?.()])
    if (loadErrorPage) {
      state.errorPage ??= (page as PageModule | undefined)?.default
      state.errorPageMeta ??= (page as PageModule | undefined)?.meta
    }
    const shown = state.currentRoute
    const match = matchPath(startURL.pathname)
    if (!chain || !shown || !match || state.errorPageRendered || chain !== state.hookChain) {
      state.resumePending = false
      return undefined
    }
    const built = await resolveSearch(toResolvedRoute(startURL, match, modules), modules)
    const meta = shown.meta.layout === undefined ? built.meta : { ...built.meta, layout: shown.meta.layout }
    const route: ResolvedRoute = { ...shown, params: built.params, search: built.search, meta, matched: built.matched }
    state.resumePending = false
    if (state.currentRoute !== shown || state.errorPageRendered) return undefined
    state.currentRoute = route
    chain.modules = modules
    chain.route = route
    if (state.paintedPage) state.paintedPage = { ...state.paintedPage, meta: route.meta }
    setRouteHeads(app.head as Partial<Head> | undefined, metaHeads(route))
    return { shown, route }
  }

  /** Repaints the page on screen with `next` through the adapter's `update`: same route, same tree, no history entry, no scroll. */
  async function repaint(
    stale: () => boolean,
    next: Payload,
    committed?: () => void,
    changed?: ResolvedRoute["meta"],
  ): Promise<boolean> {
    const url = pageURL()
    const match = matchPath(url.pathname)
    const route = state.currentRoute
    if (!match || !route) return false
    const meta = changed ?? route.meta
    let modules: PageModule[]
    let extras: [ResolvedLayout | undefined, unknown, (Covering | undefined)[], unknown[], LoadedSlot[]]
    try {
      modules = await loadModules(match.chain)
      extras = await Promise.all([
        loadLayout(meta, layouts),
        loadAppRoot(appRootOf(appRoot, meta)),
        startBoundaries(match.chain),
        loadTemplates(match.chain),
        loadSlots(match, true, startBoundaries),
      ])
    } catch (error) {
      if (!stale()) pageFailed(error)
      return false
    }
    if (stale()) return false
    state.shownPayload = next
    committed?.()
    const headChanged = syncHead(url, metaHeads(route), next.boundary !== undefined, match.chain.at(-1)?.files)
    const painted = paint(parent, url, stale, () => {
      const tree = outlets(
        renderTree(match, modules, extras[0], extras[1], extras[2], extras[3], route),
        match,
        extras[4],
        route,
        next,
      )
      return runUpdate(updateContext(url, route, tree, next), false)
    })
    if ((typeof painted === "string" ? painted : await painted) === "failed") return false
    if (headChanged) (app.head as Partial<Head> | undefined)?.apply?.()
    return !stale()
  }

  /** A refresh that failed shows the error page at the current URL with no history entry. */
  function pageFailed(raw: unknown): void {
    const error = toPageError(raw)
    navigationError(error, "navigation", undefined)
    logShownError(error)
    showErrorPage(error, pageURL())
  }

  return { repaint, pageFailed, resumeShown }
}
