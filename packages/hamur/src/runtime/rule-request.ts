import { requestOf, type RequestInput } from "../shared/request-input.ts"
import { parseCookies } from "../shared/cookie.ts"
import type { RuleRequest } from "../shared/route-rules.ts"

export function ruleRequest(request: RequestInput, url: URL, host: () => string): RuleRequest {
  // Host admission and creating a native Request must wait for a condition that reads them.
  let cookies: Record<string, string> | undefined
  let hostname: string | undefined
  return {
    method: request.method,
    query: url.searchParams,
    get headers() {
      return requestOf(request).headers
    },
    get cookies() {
      return (cookies ??= parseCookies(request.headers.get("cookie")))
    },
    get host() {
      return (hostname ??= host())
    },
  }
}
