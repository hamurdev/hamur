import type { Payload } from "../../adapter/types.ts"
import type { AppContext } from "../../app/app.ts"
import type { RouteRule } from "../../config/types.ts"
import type { ForwardedCookies } from "../../server/cookie.ts"
import { eventInternals, type HamurEvent } from "../../server/event.ts"
import type { StaticWindow } from "./static-window.ts"

export interface PageRenderCall {
  context?: Record<string, unknown>
  payload?: Payload
  error?: { value: unknown }
}

/** What the steps of a request leave for each other; a cache fork has its own. */
export interface RequestState {
  /** `renderPage` made the request: the context to merge and the payload the render built. */
  pageRender?: PageRenderCall | undefined
  /** The headers are settled, so a cookie of an in-process call no longer reaches the answer. */
  sent?: boolean
  /** The answer depends on `Accept`. */
  negotiated?: boolean
  /** An `isr` page or `GET` route answer that runs through no page cache because only the CDN keeps it. */
  keptByCdnAlone?: boolean
  /** The answer keeps its own `cache-control: no-store`: a route rule must not let a CDN answer the next call. */
  ownCacheControl?: boolean
  /** A public file answers. */
  file?: boolean
  /** The path is a page under a `prerender: "shell"` rule: each answer but a file is `private, no-store`, whatever a rule set. */
  shell?: boolean
  /** Authorization values accepted by route rules across all passes of this request. */
  basicAuthCredentials?: Set<string>
  /** The proxy passes the target's cookies to its caller without adding them to the caller's cookie jar. */
  proxied?: boolean
  /** The rule of the path a rewrite went to. */
  targetRule?: RouteRule
  /** The app path, with its query, asked for (`useRoute().mask`) and the one a rewrite rendered for (`payload.rewrite`). */
  rewritten?: { from: string; to: string }
  app?: AppContext
  cookies?: ForwardedCookies
  staticWindow?: StaticWindow | undefined
  /** The error handlers run, so an error inside them does not enter them again. */
  inErrorHandlers?: boolean
}

export const requestState = (event: HamurEvent): RequestState => (eventInternals(event).requestState ??= {})
