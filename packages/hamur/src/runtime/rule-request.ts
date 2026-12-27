import { parseCookies } from "../shared/cookie.ts"
import type { RuleRequest } from "../shared/route-rules.ts"

export function ruleRequest(request: Request, url: URL, host: () => string): RuleRequest {
  let cookies: Record<string, string> | undefined
  let hostname: string | undefined
  return {
    method: request.method,
    query: url.searchParams,
    headers: request.headers,
    get cookies() {
      return (cookies ??= parseCookies(request.headers.get("cookie")))
    },
    // Only conditions on the host require host admission.
    get host() {
      return (hostname ??= host())
    },
  }
}
