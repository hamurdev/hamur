import { createError } from "../app/error.ts"
import { corsOrigin, corsPlan } from "../shared/cors-plan.ts"
import type { RouteRule } from "../shared/route-rules.ts"
import { eventInternals, type HamurEvent } from "./event.ts"
import { getRequestURL, ownRequestURL, pinnedOrigin, requestTenant } from "./utils.ts"

export const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"])
const FORM_TYPES = new Set(["application/x-www-form-urlencoded", "multipart/form-data", "text/plain"])

function formStyle(contentType: string | null): boolean {
  if (contentType === "application/json") return false
  if (contentType === null) return true
  return FORM_TYPES.has(contentType.split(";")[0]!.trim().toLowerCase())
}

export function sameHost(origin: string, host: string): boolean {
  try {
    const url = new URL(origin)
    return url.origin !== "null" && url.host === host
  } catch {
    return false
  }
}

/**
 * With a public origin (a tenant's `url` for a tenant's request) `origin` must be that origin, scheme and port included, or for a
 * tenant's request the host it was sent to, one of the tenant's own, under the scheme of its `url`; without one its host must be the request's.
 */
export function sameRequestOrigin(event: HamurEvent, origin: string): boolean {
  const pinned = pinnedOrigin(event)
  if (!pinned) return sameHost(origin, getRequestURL(event).host)
  try {
    const own = new URL(pinned)
    if (new URL(origin).origin === own.origin) return true
    return (
      requestTenant(event) !== undefined &&
      sameHost(origin, ownRequestURL(event).host) &&
      new URL(origin).protocol === own.protocol
    )
  } catch {
    return false
  }
}

function allowed(rule: RouteRule, allow: readonly string[], origin: string | null): boolean {
  if (rule.cors && corsOrigin(corsPlan(rule.cors).match, origin) !== undefined) return true
  return origin !== null && (allow.includes(origin) || (rule.originCheck?.allow ?? []).includes(origin))
}

/** Whether a cross-site form POST from the provider passes the route's origin check. */
export function originCheckPasses(event: HamurEvent, rule: RouteRule, origin: string): boolean {
  const allow = eventInternals(event).settings.originAllow
  return allow === undefined || allowed(rule, allow, origin)
}

/** Refuses cross-origin form requests unless CORS or an allow list accepts their origin. */
export function originCheck(event: HamurEvent, rule: RouteRule, options: { allow: string[] }): void {
  const request = event.request
  if (SAFE_METHODS.has(request.method)) return
  if (!formStyle(request.headers.get("content-type"))) return
  const site = request.headers.get("sec-fetch-site")
  const origin = request.headers.get("origin")
  if (site !== null) {
    if (site === "same-origin" || site === "none") return
  } else if (origin === null || sameRequestOrigin(event, origin)) return
  if (allowed(rule, options.allow, origin)) return
  throw createError({ status: 403, message: "Cross-origin request blocked" })
}
