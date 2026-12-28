import { createError, useStorage, type HamurEvent } from "hamur/server"
import { credentialTenant, DiagnosticError, sealFor, timingSafeEqual, unsealFor } from "hamur/server/internal"
import { HAMUR_E5110 } from "../diagnostics/HAMUR_E5110.ts"
import { checkSingleUse } from "./single-use.ts"
import { authPurpose, authTtl, isSealed, shown } from "./token.ts"

export interface AuthCodeOptions {
  /** The same 1 to 111 visible ASCII characters on creation and consumption. */
  purpose: string
  /** What a successful answer returns. Use only input the visitor already knows. */
  data: unknown
  /** Lifetime in seconds, default 900. */
  ttl?: number
  /** Number of guesses, from 1 to 10, default 5. */
  tries?: number
}

export interface ConsumeAuthCodeOptions {
  /** The sealed id kept by the page. */
  id: string
  /** The six digits from the email, optionally separated by spaces or dashes. */
  code: string
  purpose: string
}

interface SealedCode {
  id: string
  code: string
  tries: number
  ttl: number
  data: unknown
  tenant?: string
}

// Only creation adds OPEN. A missing counter starts at zero, even if it disappears between the guess and the spend.
const OPEN = 2 ** 40
const invalid = () => createError({ status: 400, message: "Invalid or expired code" })
const validTries = (tries: number) => Number.isInteger(tries) && tries >= 1 && tries <= 10
export const isAuthCode = (code: unknown): code is string => typeof code === "string" && /^\d{6}$/.test(code)

function drawCode(): string {
  const word = new Uint32Array(1)
  // Discard the incomplete last million so each code has the same number of draws.
  do crypto.getRandomValues(word)
  while (word[0]! >= 4_294_000_000)
  return String(word[0]! % 1_000_000).padStart(6, "0")
}

/** Return only the id to the page and send only the code by email. */
export async function createAuthCode(
  event: HamurEvent,
  options: AuthCodeOptions,
): Promise<{ id: string; code: string }> {
  const purpose = `hamur-auth-code:${authPurpose(options?.purpose, "createAuthCode")}` as const
  const ttl = authTtl(options.ttl, "createAuthCode")
  const { tries = 5 } = options
  if (!validTries(tries))
    throw new DiagnosticError(HAMUR_E5110, {
      subject: "createAuthCode tries",
      expected: "an integer from 1 to 10",
      shown: shown(tries),
    })
  await checkSingleUse("createAuthCode")
  const tenant = credentialTenant(event)
  const code = drawCode()
  const record: SealedCode = {
    id: crypto.randomUUID(),
    code,
    tries,
    ttl,
    data: options.data,
    ...(tenant === undefined ? {} : { tenant }),
  }
  const id = await sealFor(record, { purpose, ttl })
  await useStorage("session").increment(`auth-code:${record.id}`, OPEN, { ttl })
  return { id, code }
}

/** Spend one try before comparing the digits. Only the first correct answer returns the sealed data. */
export async function consumeAuthCode<T = unknown>(event: HamurEvent, options: ConsumeAuthCodeOptions): Promise<T> {
  const purpose = `hamur-auth-code:${authPurpose(options?.purpose, "consumeAuthCode")}` as const
  await checkSingleUse("consumeAuthCode")
  const { id, code } = options
  if (typeof id !== "string" || typeof code !== "string") throw invalid()
  const digits = code.replace(/[ -]/g, "")
  if (!isAuthCode(digits)) throw invalid()
  const record = await unsealFor<SealedCode>(id, { purpose })
  if (!isSealed(record) || !validTries(record.tries) || !isAuthCode(record.code)) throw invalid()
  if (record.tenant !== credentialTenant(event)) throw invalid()
  const store = useStorage("session")
  const key = `auth-code:${record.id}`
  const { ttl } = record
  const count = await store.increment(key, 1, { ttl })
  if (count <= OPEN || count > OPEN + record.tries) throw invalid()
  if (!timingSafeEqual(digits, record.code)) throw invalid()
  const spent = await store.increment(key, 2 * OPEN, { ttl })
  if (spent <= 3 * OPEN || spent >= 4 * OPEN) throw invalid()
  return record.data as T
}
