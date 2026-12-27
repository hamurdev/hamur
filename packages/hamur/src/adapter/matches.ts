import { pageParamNames } from "../router/pattern.ts"
import type { MatchedRoute } from "./api.ts"
import type { ResolvedRoute } from "./types.ts"

/**
 * `route.matched`, outermost first, with the `params` its path names and as `data` the values of its reads (`payload.reads`).
 * Only a route of the current chain is read, so another page's data never shows; a route without reads has `data: undefined`.
 */
export function matchesOf(
  route: Pick<ResolvedRoute, "matched" | "params">,
  reads: Record<string, unknown> = {},
): MatchedRoute[] {
  return route.matched.map((match) => ({
    ...match,
    params: Object.fromEntries(
      pageParamNames(match.path)
        .filter((name) => Object.hasOwn(route.params, name))
        .map((name) => [name, route.params[name]!]),
    ),
    data: Object.hasOwn(reads, match.name) ? reads[match.name] : undefined,
  }))
}
