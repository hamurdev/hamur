import { readBody, isHamurError, createError, type HamurEvent } from "hamur/server"
import { sameRequestOrigin } from "hamur/server/internal"

export type Body = Record<string, unknown>

export const answer = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { "cache-control": "private, no-store" } })

export const bad = (message: string) => createError({ status: 400, message })

export const shown = (value: unknown) => JSON.stringify(value) ?? String(value)

export const isObject = (value: unknown): value is Body =>
  typeof value === "object" && value !== null && !Array.isArray(value)

export async function bodyOf(event: HamurEvent): Promise<Body> {
  const body = await readBody(event)
  if (!isObject(body)) throw bad("The body must be a JSON object")
  return body
}

/** The `version` a change carries: the version of the entry the editor opened. */
export function versionOf(body: Body, opened = "entry"): number {
  const { version } = body
  if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 0)
    throw bad(`version must be the version of the ${opened} you opened, an integer (got ${shown(version)})`)
  return version
}

/** The answer of a refusal thrown, with the issues of `data` a schema refuses; any other error is thrown on. */
export function answerRefusal(error: unknown): Response {
  if (!isHamurError(error)) throw error
  const { issues } = (error.data ?? {}) as { issues?: unknown }
  return answer({ message: error.message, ...(issues === undefined ? {} : { issues }) }, error.status)
}

const WRITES = new Set(["POST", "PUT", "PATCH", "DELETE"])

/** A JSON answer `{ message }` that no cache keeps. */
export const answerMessage = (status: number, message: string): Response => answer({ message }, status)

/**
 * `Sec-Fetch-Site` when the browser sends it, else the `Origin` header against the site's origin: the tenant's, scheme and port
 * included, or the host of it that was asked, under `app.origin`, else the request's host; `Origin: null` never passes. A request with
 * neither is no browser's.
 */
export function sameOrigin(event: HamurEvent): boolean {
  const { headers } = event.request
  const site = headers.get("sec-fetch-site")
  if (site !== null) return site === "same-origin" || site === "none"
  const origin = headers.get("origin")
  return origin === null || sameRequestOrigin(event, origin)
}

/** The 415 of a write whose body is not `application/json`. */
export function refuseType({ request }: HamurEvent): Response | undefined {
  const type = request.headers.get("content-type")?.split(";")[0]!.trim().toLowerCase()
  return type === "application/json" ? undefined : answerMessage(415, "CMS writes take application/json")
}

/**
 * The refusal of a CMS write that breaks its rules, read before its body and its session: the origin check against the site's own
 * origin, so another tenant's host is refused too, then `application/json` only, which no HTML form can send. `undefined` lets it
 * through, as it does every read.
 */
export function refuseWrite(event: HamurEvent): Response | undefined {
  if (!WRITES.has(event.request.method)) return undefined
  if (!sameOrigin(event)) return answerMessage(403, "Cross-origin request blocked")
  return refuseType(event)
}
