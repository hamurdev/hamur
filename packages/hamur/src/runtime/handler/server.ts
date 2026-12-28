import type { HamurError } from "../../app/error.ts"
import type { HamurRedirect } from "../../app/redirect.ts"
import { defaultPipeline } from "../../pipeline/index.ts"
import { stageOrder, type PipelineFetch, type StageName } from "../../pipeline/stages.ts"
import { peekAppKey } from "../../server/crypto/app-key.ts"
import type { DraftBuild } from "../../server/draft.ts"
import type { EventSettings, EventTelemetry, HamurEvent } from "../../server/event.ts"
import type { FetchLogOptions } from "../../server/fetch-log.ts"
import type { McpMetadata } from "../../server/mcp/metadata.ts"
import type { RevalidateEndpoint } from "../../server/revalidate-endpoint.ts"
import type { TaskEndpoint } from "../../server/task-endpoint.ts"
import type { WebSocketHooks, WebSocketOptions } from "../../server/websocket.ts"
import { getReroute } from "../../shared/reroute.ts"
import type { RouteRules } from "../../shared/route-rules.ts"
import type { SiteConfig } from "../../shared/site.ts"
import type { TrailingSlash } from "../../shared/url.ts"
import type { AccessContext } from "./access.ts"
import type { CacheContext } from "./cache.ts"
import type { CdnContext } from "./cdn.ts"
import type { DocumentContext } from "./document.ts"
import type { ErrorsContext } from "./errors.ts"
import type { MatchContext } from "./match.ts"
import type { AppHandlerOptions } from "./options.ts"
import type { createPages } from "./pages.ts"
import type { RenderPage } from "./render.ts"
import type { Platform, ResponseContext } from "./response.ts"
import type { ServerComponentContext } from "./server-component.ts"
import type { ServerFunctionContext } from "./server-function.ts"
import type { SetupContext } from "./setup.ts"
import type { StaticContext } from "./static.ts"
import type { TracingContext } from "./tracing.ts"

export interface HandlerParts {
  settings: () => EventSettings
  setupContext: SetupContext
  healthPath: string | undefined
  buildId: Promise<string>
  staticContext: StaticContext
  accessContext: AccessContext
  matchContext: MatchContext
  cacheContext: CacheContext
  serverFunctionContext: ServerFunctionContext
  errorsContext: ErrorsContext
  routing: {
    caseSensitive: boolean
    trailingSlash: TrailingSlash
    originCheck: false | { allow: string[] }
    rules: RouteRules
    revalidate: RevalidateEndpoint | undefined
    fallbackPrefix: string | undefined
    maintenance: { storage: string } | undefined
    appFetch: PipelineFetch
    runsStage: (name: StageName, event?: HamurEvent) => boolean
    redirectAnswer: (redirect: HamurRedirect, event: HamurEvent, url: URL) => Response
  }
  endpoints: {
    devTasks: boolean
    taskEndpoint: TaskEndpoint
    mcpMetadata: McpMetadata | undefined
    syncedHooks: () => WebSocketHooks & WebSocketOptions
    serverComponentContext: ServerComponentContext
  }
  delivery: {
    devFetchLog: FetchLogOptions | undefined
    telemetry: EventTelemetry
    fileCsp: string | undefined
    cspHeader: string | undefined
    reportingHeader: Array<[string, string]>
    responseContext: ResponseContext
    cdnContext: CdnContext
    tracingContext: TracingContext
  }
  rendering: {
    rootNotFound: AppHandlerOptions["notFound"]
    redirectPage: unknown
    documentContext: DocumentContext
    pages: ReturnType<typeof createPages> | undefined
    siteOf: (event: HamurEvent) => SiteConfig | undefined
    render: RenderPage
    noPage: () => HamurError
  }
}

export type Mode = "request" | "prerender" | "renderPage"

export interface Server extends HandlerParts {
  serveProxy: (request: Request, caller: HamurEvent, platform: Platform) => Promise<Response>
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
}

export function startedServer(context: HandlerParts, build: string, serveProxy: Server["serveProxy"]): Server {
  const {
    setupContext,
    routing: { appFetch },
  } = context
  const { dev, baseURL } = setupContext
  return {
    ...context,
    serveProxy,
    build,
    startError: setupContext.startFailure,
    custom: appFetch !== defaultPipeline,
    order: stageOrder(appFetch),
    tenants: setupContext.tenants?.active === true,
    appKey: Boolean(peekAppKey()),
    draftBuild: { buildId: build, dev, path: baseURL },
    reroutes: getReroute()?.input !== undefined,
  }
}
