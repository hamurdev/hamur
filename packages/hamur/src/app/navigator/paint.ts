import type { NavigatorHost } from "./index.ts"

/** Only the update that still owns the screen may replace it with an error page. */
export function paint(
  host: NavigatorHost,
  url: URL,
  stale: () => boolean,
  update: () => void | Promise<void>,
  failed?: (error: unknown) => void,
): boolean | Promise<boolean> {
  const { state } = host
  const report = (error: unknown, deliberate = false) => {
    host.appError(error, "render")
    if (!deliberate) host.logRenderFailure(error)
  }
  const fail = (error: unknown) => {
    const deliberate = error === state.shownDuringUpdate
    state.shownDuringUpdate = undefined
    failed?.(error)
    report(error, deliberate)
    if (!stale() && !host.showErrorPage(error, url)) host.loadDocument(url.href)
    return false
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
  if (!pending) return true
  const { renders } = state
  return pending.then(
    () => true,
    (error: unknown) => {
      if (state.destroyed) return false
      if (state.renders === renders) return fail(error)
      if (!stale()) report(error)
      return true
    },
  )
}
