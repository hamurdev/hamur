/// <reference path="../env.d.ts" />
import { createError, useStorage, type HamurEvent } from "hamur/server"
import { sealFor, unsealFor, DiagnosticError } from "hamur/server/internal"
import { checkSingleUse } from "./single-use.ts"
import { HAMUR_E5110 } from "../diagnostics/HAMUR_E5110.ts"

const DEFAULT_TTL = 900
// the seal purpose is at most 128 characters, 17 of them "hamur-auth-token:"
const PURPOSE = /^[\x21-\x7e]{1,111}$/
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export interface AuthTokenOptions {
  /** What the token is for, such as `"verify-email"` or `"magic-link"`: 1 to 111 visible ASCII characters; only `consumeAuthToken` with the same purpose opens it. */
  purpose: string
  /** What `consumeAuthToken` returns, such as `{ userId, email }`; sealed, so it cannot be read or changed without the app key. */
  data: unknown
  /** Seconds the token stays valid, a positive integer; default 900 (15 minutes). */
  ttl?: number
}

interface Sealed {
  id: string
  ttl: number
  data: unknown
}

export const shown = (value: unknown): string => (typeof value === "string" ? JSON.stringify(value) : String(value))

const spent = () => createError({ status: 400, message: "Token expired or already used" })

export function authPurpose(purpose: unknown, name: string): string {
  if (typeof purpose !== "string" || !PURPOSE.test(purpose))
    throw new DiagnosticError(HAMUR_E5110, {
      subject: `${name} purpose`,
      expected: "1 to 111 visible ASCII characters",
      shown: shown(purpose),
    })
  return purpose
}

export function authTtl(given: number | undefined, name: string): number {
  const ttl = given ?? DEFAULT_TTL
  if (!Number.isSafeInteger(ttl) || ttl <= 0)
    throw new DiagnosticError(HAMUR_E5110, {
      subject: `${name} ttl`,
      expected: "a positive integer of seconds",
      shown: shown(ttl),
    })
  return ttl
}

export const isSealed = (value: unknown): value is Sealed =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as Sealed).id === "string" &&
  ID.test((value as Sealed).id) &&
  Number.isSafeInteger((value as Sealed).ttl) &&
  (value as Sealed).ttl > 0

/** A sealed token for one `purpose` that `consumeAuthToken` opens once, within `ttl` seconds; mail it yourself. */
export async function createAuthToken(event: HamurEvent, options: AuthTokenOptions): Promise<string> {
  const purpose = `hamur-auth-token:${authPurpose(options?.purpose, "createAuthToken")}` as const
  const ttl = authTtl(options.ttl, "createAuthToken")
  const value: Sealed = { id: crypto.randomUUID(), ttl, data: options.data }
  return sealFor(value, { purpose, ttl })
}

/**
 * The `data` of a token `createAuthToken` made for `purpose`, once; a malformed, expired, used or other-purpose token
 * throws 400 `Token expired or already used`. The token is spent before this returns, so call it only when the request is ready to
 * finish (a POST, not the GET a mailed link opens: mail scanners fetch links). Single use counts on the `session` mount (`auth-token:<id>`).
 */
export async function consumeAuthToken<T = unknown>(event: HamurEvent, token: string, purpose: string): Promise<T> {
  const sealedFor = `hamur-auth-token:${authPurpose(purpose, "consumeAuthToken")}` as const
  await checkSingleUse("consumeAuthToken")
  const sealed = typeof token === "string" ? await unsealFor(token, { purpose: sealedFor }) : undefined
  if (!isSealed(sealed)) throw spent()
  if ((await useStorage("session").increment(`auth-token:${sealed.id}`, 1, { ttl: sealed.ttl })) !== 1) throw spent()
  return sealed.data as T
}
