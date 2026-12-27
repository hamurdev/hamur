import { type RequestInput } from "../../shared/request-input.ts"
import { pagePatterns, type LazyRoute, type RouteTable, type TableMatch } from "../../app/routes.ts"
import { expandOptional, MalformedPathError, parsePattern, type RequestPath } from "../../router/index.ts"
import { acceptsHtml } from "../../server/handler.ts"
import {
  routeForMethod,
  sameShape,
  type LazyServerRoute,
  type ServerPathMatch,
  type ServerRouter,
} from "../../server/routes.ts"
import type { PathShape } from "../../shared/route-rules.ts"
import { redirectedForm, type TrailingSlash } from "../../shared/url.ts"

const ANY = "*"
/** What answers one method of an entry. */
export type Terminal =
  | { kind: "handler"; route: LazyServerRoute; negotiates: boolean }
  | { kind: "options"; allow: string }
  | { kind: "not allowed"; allow: string; allowWithOptions: string }
  | { kind: "malformed" }
  | { kind: "none" }

export interface PlanEntry {
  /** The pattern of the handler routes at the path. */
  route: string | undefined
  /** The patterns of the page the path renders, as `pagePatterns` gives them. */
  page: readonly string[] | undefined
  /** What the route rules know of its paths, the handler pattern's and the page's; none for a path without either. */
  shapes: readonly PathShape[]
  /** A page that is not a catch-all matches, handlers of a catch-all page's shape take no `GET`, or the page router refused the path: a page answers whatever the request accepts. */
  concrete: boolean
  /** The routers that refused the path's escapes; each answers 400 at the stage that asks it. */
  malformed: { routes: boolean; page: boolean } | undefined
  methods: ReadonlyMap<string, LazyServerRoute> | undefined
  negotiates: boolean
}

/**
 * The entry of a path and what the path adds to it. Where a page has a param matcher, each read of a page fact matches the
 * path there and then, so the app's matcher runs, and throws, at the stage that asks.
 */
export interface Found {
  /** Reading a page fact runs the app's matcher. */
  asksApp: boolean
  entry: PlanEntry
  /** The entry's terminal for the request's method. */
  terminal: Terminal
  /** The params of the handler pattern. */
  params: Record<string, string | string[]>
  /** The page match of the path. */
  page: TableMatch | undefined
  /** The page path with its static text lower-cased, `app.baseURL` included, where the request has a capital there. */
  lowerCased: string | undefined
  /** The page path with or without its trailing slash, as `app.trailingSlash` asks. */
  slashed: string | undefined
  /** A public file may answer the path, before what else has it. */
  file: boolean
}

export type Finder = (path: string, method: string) => Found

export interface FindContext {
  routes: LazyRoute[]
  table: RouteTable
  serverRouter: ServerRouter
  baseURL: string
  caseSensitive: boolean
  trailingSlash: TrailingSlash
  /** Whether a public file may answer a path. */
  servesFile: (path: string) => boolean
}

type PathFacts = Omit<Found, "terminal" | "asksApp">

interface Matched<T> {
  value: T | undefined
  malformed: boolean
}

const NONE: Terminal = { kind: "none" }
const MALFORMED: Terminal = { kind: "malformed" }

function terminalOf(entry: PlanEntry, method: string): Terminal {
  if (entry.malformed?.routes) return MALFORMED
  const { methods, negotiates, concrete } = entry
  if (!methods) return NONE
  const route = routeForMethod(methods, method)
  if (route) return { kind: "handler", route, negotiates: reads(method) && negotiates }
  if (concrete && reads(method)) return NONE
  const allowed = new Set(methods.keys())
  if (concrete) allowed.add("GET")
  if (allowed.has("GET")) allowed.add("HEAD")
  const allow = [...allowed].sort().join(", ")
  allowed.add("OPTIONS")
  const allowWithOptions = [...allowed].sort().join(", ")
  return method === "OPTIONS"
    ? { kind: "options", allow: allowWithOptions }
    : { kind: "not allowed", allow, allowWithOptions }
}

const reads = (method: string) => method === "GET" || method === "HEAD"

const hasMatchers = (routes: readonly LazyRoute[]): boolean =>
  routes.some(
    ({ matchers, children, slots }) =>
      matchers !== undefined ||
      hasMatchers(children) ||
      Object.values(slots ?? {}).some((slot) => hasMatchers(slot.routes)),
  )

const refused = <T>(match: () => T | undefined): Matched<T> => {
  try {
    return { value: match(), malformed: false }
  } catch (error) {
    if (error instanceof MalformedPathError) return { value: undefined, malformed: true }
    throw error
  }
}

/** Slotted pages and pages with user matchers must match at render time. */
export function pageRequest(found: Found) {
  if (found.asksApp || !found.page || found.page.slots) return undefined
  return { page: { ...found.page, params: structuredClone(found.page.params) } }
}

export function createFinder({
  routes,
  table,
  serverRouter,
  baseURL,
  caseSensitive,
  trailingSlash,
  servesFile,
}: FindContext): Finder {
  const base = baseURL.replace(/\/+$/, "")
  const asksApp = hasMatchers(routes)
  const entryOf = (routed: Matched<ServerPathMatch>, paged: Matched<TableMatch>): PlanEntry => {
    const route = routed.value?.path
    const own = paged.value && pagePatterns(paged.value)
    const malformed =
      routed.malformed || paged.malformed ? { routes: routed.malformed, page: paged.malformed } : undefined
    const negotiates =
      route !== undefined &&
      own !== undefined &&
      own.flatMap(expandOptional).some((pattern) => sameShape(pattern, route))
    const methods = routed.value?.methods
    const left = negotiates && !methods?.has("GET") && !methods?.has(ANY)
    const concrete = left || malformed?.page === true || (own !== undefined && !own[0]!.includes("**"))
    return {
      route,
      page: own,
      shapes: [
        ...(route === undefined ? [] : [{ patterns: [parsePattern(route, { escapes: false })], caseSensitive: true }]),
        ...(own ? [{ patterns: expandOptional(own[0]!).map((path) => parsePattern(path)), caseSensitive }] : []),
      ],
      concrete,
      malformed,
      methods,
      negotiates,
    }
  }

  const routeAt = (path: string, shared: RequestPath) => refused(() => serverRouter.at(path, shared))
  const pageAt = (path: string, shared?: RequestPath) => refused(() => table.match(path, shared))
  const lowerCasedOf = (page: TableMatch | undefined) => page?.canonical && `${base}${page.canonical}`

  const slashedOf = (path: string): string | undefined => {
    const slashed = redirectedForm(path, baseURL, trailingSlash)
    return slashed !== undefined && pageAt(slashed).value ? slashed : undefined
  }

  const resolve = (path: string): PathFacts => {
    const shared = {}
    const routed = routeAt(path, shared)
    const paged = pageAt(path, shared)
    return {
      entry: entryOf(routed, paged),
      params: routed.value?.params ?? {},
      page: paged.value,
      lowerCased: lowerCasedOf(paged.value),
      slashed: slashedOf(path),
      file: servesFile(path),
    }
  }

  const matchedWhenRead = (path: string, method: string): Found => {
    const shared = {}
    const routed = routeAt(path, shared)
    const own = terminalOf(entryOf(routed, { value: undefined, malformed: false }), method)
    const asksPage = own.kind === "handler" ? reads(method) : own.kind === "options" || own.kind === "not allowed"
    return {
      asksApp: true,
      params: routed.value?.params ?? {},
      file: servesFile(path),
      get terminal() {
        return asksPage ? terminalOf(entryOf(routed, pageAt(path, shared)), method) : own
      },
      get entry() {
        return entryOf(routed, pageAt(path, shared))
      },
      get page() {
        return pageAt(path, shared).value
      },
      get lowerCased() {
        return lowerCasedOf(pageAt(path, shared).value)
      },
      get slashed() {
        return slashedOf(path)
      },
    }
  }

  return (path, method) => {
    if (asksApp) return matchedWhenRead(path, method)
    const facts = resolve(path)
    return { ...facts, asksApp: false, terminal: terminalOf(facts.entry, method) }
  }
}

/** The handler route that answers the request: the path has one for its method, and no page of its shape takes a request that accepts HTML. */
export function answeringRoute({ terminal }: Found, request: RequestInput): LazyServerRoute | undefined {
  return terminal.kind === "handler" && !(terminal.negotiates && acceptsHtml(request)) ? terminal.route : undefined
}

/** The handler pattern or the page route path that answers a request, for the request log, spans, CDN tags and error hooks. */
export function foundRoute(found: Found, request: RequestInput): string | undefined {
  if (found.terminal.kind === "malformed") return undefined
  return answeringRoute(found, request)?.path ?? found.page?.chain.at(-1)?.path
}
