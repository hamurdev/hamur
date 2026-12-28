/// <reference path="../env.d.ts" />
import { email as configured, loadMail, siteUrl, templates } from "#hamur/auth/email"
import { baseURL } from "#hamur/auth/guards"
import { useSiteConfig, type HamurEvent } from "hamur/server"
import { absoluteUrl, escapeXml, DiagnosticError } from "hamur/server/internal"
import { HAMUR_E5107 } from "../diagnostics/HAMUR_E5107.ts"
import { isAppPath } from "../runtime/targets.ts"
import type { AuthLinkPurpose } from "../types.ts"
import { isAuthCode } from "./code.ts"
import { createAuthToken } from "./token.ts"
import { HAMUR_E5110 } from "../diagnostics/HAMUR_E5110.ts"
import { HAMUR_E5130 } from "../diagnostics/HAMUR_E5130.ts"

const TEXT: Record<AuthLinkPurpose, { subject(site: string): string; intro(site: string): string; action: string }> = {
  "magic-link": {
    subject: (site) => `Sign in to ${site}`,
    intro: (site) => `Use this link to sign in to ${site}:`,
    action: "Sign in",
  },
  "verify-email": {
    subject: () => "Confirm your email",
    intro: (site) => `Use this link to confirm your email address for ${site}:`,
    action: "Confirm your email",
  },
  "password-reset": {
    subject: () => "Reset your password",
    intro: (site) => `Use this link to set a new password for ${site}:`,
    action: "Reset your password",
  },
}

/** The shape of one address, without a character JSON escapes, so `redacted` finds it in an error; `sendMail` checks the rest. */
const ADDRESS = /^[^\s@"\\\x00-\x1f\x7f]+@[^\s@"\\\x00-\x1f\x7f]+$/

function body(purpose: AuthLinkPurpose, site: string, url: string, expiresAt: Date, code?: string): string {
  const { intro, action } = TEXT[purpose]
  const until = expiresAt.toISOString().slice(0, 16).replace("T", " ")
  const ending =
    code === undefined
      ? `The link works once, until ${until} UTC. If you did not ask for it, ignore this email.`
      : `Or enter this code on the page that asked for it: ${code}</p><p>The link and the code each work once. The link works until ${until} UTC. If you did not ask for this, ignore this email.`
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head><body><p>${escapeXml(intro(site))}</p><p><a href="${escapeXml(url)}">${action}</a></p><p>${ending}</p></body></html>`
}

/** A mail server may quote the address or credentials in its response. */
function redacted(error: unknown, token: string, email: string, code?: string): unknown {
  let at = error
  while (at instanceof Error || (code !== undefined && typeof at === "string")) {
    const text = at instanceof Error ? `${at.message}\n${at.stack}` : at
    if (text.includes(token) || text.includes(email) || (code !== undefined && text.includes(code))) {
      const message = (error instanceof Error ? error.message : String(error))
        .replaceAll(token, "<token>")
        .replaceAll(email, "<email>")
      return new Error(code === undefined ? message : message.replaceAll(code, "<code>"))
    }
    at = at instanceof Error ? at.cause : undefined
  }
  return error
}

/**
 * Mails `email` a link of `auth.email.<purpose>` with a single-use token; the page posts the token to a handler that calls
 * `consumeAuthToken(event, token, purpose)`, which gives `{ email, data, next }`. It looks no account up: the app decides whether to send.
 */
export async function sendAuthLink(
  event: HamurEvent,
  options: {
    purpose: AuthLinkPurpose
    /** One bare address, such as `"ada@example.com"`. */
    email: string
    /** Sealed into the token. */
    data?: unknown
    /** An app path, sealed into the token. */
    next?: string
    /** Six digits from `createAuthCode`, shown alongside the link. */
    code?: string
  },
): Promise<void> {
  const { purpose, email, data, next, code } = options
  if (!Object.hasOwn(TEXT, purpose))
    throw new DiagnosticError(HAMUR_E5110, {
      subject: "sendAuthLink purpose",
      expected: '"magic-link", "verify-email" or "password-reset"',
      shown: JSON.stringify(purpose),
    })
  if (typeof email !== "string" || !email.isWellFormed() || !ADDRESS.test(email))
    throw new DiagnosticError(HAMUR_E5130, { subject: "sendAuthLink email", expected: "one bare address" })
  if (next !== undefined && !isAppPath(next))
    throw new DiagnosticError(HAMUR_E5110, {
      subject: "sendAuthLink next",
      expected: 'an app path such as "/account"',
      shown: JSON.stringify(next),
    })
  if (code !== undefined && !isAuthCode(code))
    throw new DiagnosticError(HAMUR_E5130, {
      subject: "sendAuthLink code",
      expected: "six digits, as createAuthCode returns it",
    })
  if (!loadMail) throw new DiagnosticError(HAMUR_E5107, {})
  const site = useSiteConfig(event)
  const origin = site.url ?? siteUrl
  if (!origin) throw new Error("@hamur/auth: sendAuthLink needs site.url: a mail holds absolute links")

  const { page, template, subject, ttl } = configured[purpose]
  const expiresAt = new Date(Date.now() + ttl * 1000)
  const token = await createAuthToken(event, { purpose, data: { email, data, next }, ttl })
  const url = `${absoluteUrl(origin, baseURL, page)}?token=${token}`
  const name = site.name ?? new URL(origin).host
  const { sendMail } = await loadMail()
  try {
    await sendMail({
      // an object takes one bare address: no list, no display name
      to: { address: email },
      subject: subject ?? TEXT[purpose].subject(name),
      ...(templates.includes(template)
        ? { template, props: { url, email, expiresAt, ...(code === undefined ? {} : { code }) } }
        : { html: body(purpose, name, url, expiresAt, code) }),
    })
  } catch (error) {
    throw redacted(error, token, email, code)
  }
}
