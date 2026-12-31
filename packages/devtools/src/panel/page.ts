import type { DevtoolsPage } from "hamur/app"
import { DEVTOOLS_HOOK } from "hamur/adapter/dev"
import type { ToolbarControl } from "../toolbar/element.ts"

export const framed = window.parent !== window
export const WINDOW_PREFIX = "hamur-devtools-"
export const detached = !framed && window.name.startsWith(WINDOW_PREFIX)

export function pageHook(): (DevtoolsPage & { toolbar?: ToolbarControl }) | undefined {
  const host = framed ? window.parent : detached ? window.opener : null
  try {
    if (host && !host.closed) return host[DEVTOOLS_HOOK]
  } catch {
    // The opening tab has navigated to a different origin.
  }
}
