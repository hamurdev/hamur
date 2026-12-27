import { defaultPipeline } from "../../pipeline/index.ts"
import { stageOrder, type StageName } from "../../pipeline/stages.ts"
import { peekAppKey } from "../../server/crypto/app-key.ts"
import type { DraftBuild } from "../../server/draft.ts"
import { DEFAULT_MAX_BODY_SIZE } from "../../server/event.ts"
import { getReroute } from "../../shared/reroute.ts"
import type { HandlerParts } from "./parts.ts"

export type Mode = "request" | "prerender" | "renderPage"

export interface Server extends HandlerParts {
  /** The build id. */
  build: string
  /** The error of a failed start. */
  startError: { error: unknown } | undefined
  /** The app has its own `fetch`, so its stages may stand in another order, and one of them may be missing. */
  custom: boolean
  /** The stages in their order; absent where the app's own code runs them. */
  order: readonly StageName[] | undefined
  tenants: boolean
  appKey: boolean
  draftBuild: DraftBuild
  /** `app/reroute.ts` has an `input`. */
  reroutes: boolean
  bodyLimit: number
}
export function startedServer(context: HandlerParts, build: string): Server {
  const {
    setupContext,
    routing: { appFetch },
  } = context
  const { server, dev, baseURL } = setupContext
  return {
    ...context,
    build,
    startError: setupContext.startFailure,
    custom: appFetch !== defaultPipeline,
    order: stageOrder(appFetch),
    tenants: setupContext.tenants?.active === true,
    appKey: Boolean(peekAppKey()),
    draftBuild: { buildId: build, dev, path: baseURL },
    reroutes: getReroute()?.input !== undefined,
    bodyLimit: server.maxBodySize ?? DEFAULT_MAX_BODY_SIZE,
  }
}
