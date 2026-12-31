import { createAttemptSteps } from "./attempt-steps.ts"
import { createBoundary } from "./boundary.ts"
import { createDataRequest } from "./data-request.ts"
import type { NavigatorHost } from "./index.ts"
import { createNavigate } from "./navigate.ts"
import { createPagePrefetch } from "./page-prefetch.ts"
import { createPreloads } from "./preloads.ts"
import { createRepaint } from "./repaint.ts"
import { createSwapSteps } from "./swap-steps.ts"

export { paint } from "./repaint.ts"

export type EngineContext = ReturnType<typeof engineContext>

function engineContext(host: NavigatorHost) {
  const swap = createSwapSteps(host)
  return {
    ...host,
    ...createPreloads(host),
    ...createAttemptSteps(host),
    ...swap,
    ...createBoundary(host),
    ...createDataRequest(host),
  }
}

export function createEngine(host: NavigatorHost) {
  const context = engineContext(host)
  return {
    stopWatching: context.stopWatching,
    navigate: createNavigate(context),
    ...createRepaint(host),
    prefetch: createPagePrefetch(context).prefetch,
  }
}
