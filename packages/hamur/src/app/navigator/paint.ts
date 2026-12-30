import type { Attempt, NavigatorHost } from "./index.ts"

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
