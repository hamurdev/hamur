import { compilePattern, matchesPattern, pathSegments, splitRuleKey } from "./route-rules.ts"
import { stripBase } from "./url.ts"

export interface RoutedEntry {
  route?: string
  method?: string
}

/** A middleware route is a rule key matched as GET. Its separate method filters the actual request. */
function middlewarePattern(route: string, caseSensitive: boolean) {
  const { method, pattern } = splitRuleKey(String(route))
  const matcher = compilePattern(pattern, caseSensitive)
  return method === undefined || method === "GET" ? matcher : false
}

export function assertRoutePattern(route: string): void {
  middlewarePattern(route, true)
}

const methodApplies = (entry: RoutedEntry, method: string): boolean =>
  entry.method === undefined || entry.method === method || (entry.method === "GET" && method === "HEAD")

/** A rewrite starts a new pass. Within the pass only the method can change between entries. */
export function requestMatcher(pathname: string, baseURL: string, caseSensitive: boolean) {
  let decoded: string[] | undefined
  return (entry: RoutedEntry, method: string): boolean => {
    if (!methodApplies(entry, method)) return false
    if (entry.route === undefined) return true
    if (!decoded) {
      const path = stripBase(pathname, baseURL)
      if (path === undefined) return false
      decoded = pathSegments(path).decoded
    }
    const pattern = middlewarePattern(entry.route, caseSensitive)
    return pattern !== false && matchesPattern(pattern, decoded)
  }
}
