import type { NavigatorHost } from "./index.ts"
import type { AdapterClientEntry, ResolvedRoute } from "../../adapter/types.ts"
import type { ErrorPageProps } from "../error.ts"
import type { Head } from "../head.ts"
import type { Covering, PageModule, ResolvedLayout, TableMatch } from "../routes.ts"

export function createBoundary(context: NavigatorHost) {
  const {
    app,
    payload,
    updateContext,
    errorStore,
    appPathname,
    syncHead,
    dropErrorTitle,
    setError,
    withoutFormState,
    runUpdate,
    routeHooks,
    settleStyles,
    appError,
    showErrorPage,
    loadDocument,
    pageShown,
    toPageError,
    logClient,
    logRenderFailure,
    metaHeads,
    failureId,
    boundaryTree,
    state,
  } = context

  /** The committed navigation to `url` failed in the route at `failing`: its boundary renders in its place, below the routes above it. */
  async function showBoundary(
    url: URL,
    route: ResolvedRoute,
    match: TableMatch,
    modules: PageModule[],
    [layout, rootComponent, boundaries]: [ResolvedLayout | undefined, unknown, (Covering | undefined)[]],
    failing: number,
    raw: unknown,
    css: string[],
    id: number,
    reads?: Record<string, unknown>,
  ): Promise<void> {
    const error = toPageError(raw)
    void app.hooks?.callHook("page:error", error).catch((hookError) => logClient("error", hookError))
    const props: ErrorPageProps = { ...error.toJSON(), url: appPathname(url), route: route.name }
    const boundary = { id: failureId(match.chain, failing, error.status, boundaries[failing]), error: props }
    state.shownPayload = withoutFormState({
      ...payload,
      route: route.name,
      data: {},
      reads,
      serverRendered: false,
      status: error.status,
      prerendered: undefined,
      boundary,
      slotErrors: undefined,
    })
    const headChanged = syncHead(url, metaHeads(route), true, match.chain.at(-1)?.files)
    state.shownDuringUpdate = undefined
    state.rendered = `${url.pathname}${url.search}`
    state.errorPageRendered = true
    state.slotLoading?.abort()
    let painted: ReturnType<AdapterClientEntry["update"]>
    try {
      painted = runUpdate(
        updateContext(
          url,
          route,
          boundaryTree(match, modules, layout, rootComponent, boundaries, failing, props, errorStore.clear),
          state.shownPayload,
        ),
        true,
      )
      if (state.shownDuringUpdate) throw state.shownDuringUpdate
    } catch (paintError) {
      state.shownDuringUpdate = undefined
      return boundaryFailed(paintError, url)
    }
    if (painted) {
      const mine = state.renders
      const superseded = () => id !== state.counter || state.renders !== mine
      try {
        await painted
      } catch (paintError) {
        if (!superseded()) boundaryFailed(paintError, url)
        return
      }
      if (superseded()) {
        if (state.renders === mine && !state.destroyed) pageShown()
        return
      }
    }
    if (headChanged) (app.head as Partial<Head> | undefined)?.apply?.()
    settleStyles(id, css)
    setError(undefined)
    dropErrorTitle()
    routeHooks(undefined)
    pageShown()
  }

  /** An error thrown while a boundary renders shows the app error page. */
  function boundaryFailed(error: unknown, url: URL): void {
    appError(error, "render")
    logRenderFailure(error)
    if (!showErrorPage(error, url)) loadDocument(url.href)
  }

  return { showBoundary }
}
