import type { ResolvedRoute } from "../../adapter/types.ts"
import type { Head } from "../head.ts"
import type { Covering, LoadedSlot, PageModule, ResolvedLayout, TableMatch } from "../routes.ts"
import type { Attempt, NavigatorHost } from "./index.ts"

/** New query and hash for the page on screen, through the adapter's `update`, without middleware, reads, hooks, requests or scroll. */
export type Shallow = (
  id: number,
  url: URL,
  match: TableMatch,
  commit?: () => void,
  cancel?: (route: ResolvedRoute) => Promise<boolean>,
  done?: () => void,
  direction?: string,
  record?: Attempt,
) => Promise<void>

export function createShallow(host: NavigatorHost): Shallow {
  const {
    app,
    features,
    layouts,
    appRoot,
    updateContext,
    shallowEntries,
    loadDocument,
    logClient,
    resumeShown,
    loadModules,
    resolveSearch,
    toResolvedRoute,
    loadLayout,
    loadAppRoot,
    appRootOf,
    startBoundaries,
    loadTemplates,
    loadSlots,
    featuresFor,
    withEntry,
    sameState,
    pageOf,
    withoutFormState,
    syncHead,
    metaHeads,
    outlets,
    renderTree,
    viewTransitionFor,
    runUpdate,
    routeHooks,
    pageReads,
    state,
  } = host

  return async function shallow(id, url, match, commit, cancel, done, direction, record) {
    const stale = () => id !== state.counter
    const reload = (error: unknown) => {
      if (stale()) return
      logClient("error", error)
      loadDocument(url.href)
    }
    let modules: PageModule[]
    let route: ResolvedRoute
    let extras: [ResolvedLayout | undefined, unknown, (Covering | undefined)[], unknown[], LoadedSlot[]]
    try {
      await resumeShown(record)
      modules = await loadModules(match.chain)
      route = await resolveSearch(toResolvedRoute(url, match, modules), modules)
      const [layout, rootComponent, boundaries, templates, slots] = await Promise.all([
        loadLayout(route.meta, layouts),
        loadAppRoot(appRootOf(appRoot, route.meta)),
        startBoundaries(match.chain),
        loadTemplates(match.chain),
        loadSlots(match, true, startBoundaries),
        direction ? featuresFor(route, undefined) : undefined,
      ])
      extras = [layout, rootComponent, boundaries, templates, slots]
    } catch (error) {
      return reload(error)
    }
    if (stale() || (cancel && (await cancel(route))) || stale()) return
    commit?.()
    shallowEntries.set(state.key, state.loadedPage)
    route = withEntry(route)
    const previous = state.currentRoute
    if (
      route.fullPath === state.currentRoute?.fullPath &&
      sameState(route.state, state.currentRoute.state) &&
      !state.interception
    ) {
      state.currentRoute = route
      return done?.()
    }
    state.currentRoute = route
    if (pageOf(url.href) !== state.rendered) state.shownPayload = withoutFormState(state.shownPayload)
    state.rendered = pageOf(url.href)
    const headChanged = syncHead(url, metaHeads(route), false, match.chain.at(-1)?.files)
    const closing = state.interception
    if (closing) pageReads()?.uncovered()
    state.interception = undefined
    const update = () => {
      const tree = outlets(
        renderTree(match, modules, extras[0], extras[1], extras[2], extras[3], route),
        match,
        extras[4],
        route,
        state.shownPayload,
      )
      const view = direction ? viewTransitionFor(route, previous, {}) : undefined
      let painting: Promise<void> | undefined
      const paintOnce = () =>
        (painting ??= (async () => runUpdate(updateContext(url, route, tree, state.shownPayload), false))())
      if (view) features.viewTransitions!.startViewTransition(document, paintOnce, view.types, direction!)
      return paintOnce()
    }
    // resumeShown has already loaded the navigation engine.
    if ((await features.navigate!.paint(host, url, stale, update, record)) === "failed" || stale()) return
    if (closing) host.settleStyles(id, [], true)
    if (headChanged) (app.head as Partial<Head> | undefined)?.apply?.()
    done?.()
    routeHooks({ records: match.chain, modules, route, search: url.search })
  }
}
