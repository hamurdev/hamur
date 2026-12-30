import { beforeEach, expect, mock, setSystemTime, test } from "bun:test"
import { DiagnosticError, diagnostic } from "hamur/server/internal"
import { event, mockAuthTemplates } from "../../test/oauth.ts"
import { resolveOptions } from "../options.ts"

interface Sent {
  to: { address: string }
  subject: string
  html?: string
  template?: string
  props?: { url: string; email: string; expiresAt: Date; code?: string }
}

const sent: Sent[] = []
let refuse: ((message: Sent) => Error) | undefined

mockAuthTemplates()
mock.module("#hamur/auth/single-use", () => ({ singleUse: { preset: "bun" } }))
mock.module("#hamur/auth/email", () => ({
  email: resolveOptions({ email: { "password-reset": { subject: "New password" } } }).email,
  siteUrl: "https://acme.dev",
  templates: ["AuthVerifyEmail"],
  loadMail: async () => ({
    async sendMail(message: Sent) {
      if (refuse) throw refuse(message)
      sent.push(message)
    },
  }),
}))
const { sendAuthLink } = await import("./auth-link.ts")

beforeEach(() => {
  sent.length = 0
  refuse = undefined
})

const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    (error: unknown) => error as Error,
  )

test("without the app's template, an English body links to site.url, whatever host the request names", async () => {
  const at = event("/", { headers: { host: "evil.example", "x-forwarded-host": "evil.example" } })
  await sendAuthLink(at, { purpose: "magic-link", email: "ada@example.com" })
  expect(sent).toHaveLength(1)
  const { to, subject, html } = sent[0]!
  expect([to, subject]).toEqual([{ address: "ada@example.com" }, "Sign in to acme.dev"])
  expect(html).toMatch(/<a href="https:\/\/acme\.dev\/auth\/magic-link\?token=[\w.-]+">Sign in<\/a>/)
  await sendAuthLink(at, { purpose: "password-reset", email: "ada@example.com" })
  expect(sent[1]!.subject).toBe("New password")
})

test("the app's template gets { url, email, expiresAt }", async () => {
  const before = Date.now()
  await sendAuthLink(event("/"), { purpose: "verify-email", email: "ada@example.com" })
  const { template, html, subject, props } = sent[0]!
  expect([template, html, subject]).toEqual(["AuthVerifyEmail", undefined, "Confirm your email"])
  expect(Object.keys(props!)).toEqual(["url", "email", "expiresAt"])
  expect(props!.url).toStartWith("https://acme.dev/auth/verify-email?token=")
  expect(props!.email).toBe("ada@example.com")
  expect(props!.expiresAt.getTime()).toBeGreaterThanOrEqual(before + 86_400_000)
})

test("a next outside the app and an unknown purpose throw before anything is sent", async () => {
  for (const next of ["https://evil.example", "//evil.example", "/\\evil.example", "account"]) {
    const error = await failure(sendAuthLink(event("/"), { purpose: "magic-link", email: "ada@example.com", next }))
    expect(error).toBeInstanceOf(DiagnosticError)
    expect(error!.message).toBe(
      diagnostic(
        {
          code: "HAMUR_E5110",
          message: `sendAuthLink next must be an app path such as "/account" (got ${JSON.stringify(next)})`,
        },
        {},
      ),
    )
  }
  const error = await failure(
    sendAuthLink(event("/"), { purpose: "toString" as "magic-link", email: "ada@example.com" }),
  )
  expect(error!.message).toBe(
    diagnostic(
      {
        code: "HAMUR_E5110",
        message: 'sendAuthLink purpose must be "magic-link", "verify-email" or "password-reset" (got "toString")',
      },
      {},
    ),
  )
  expect(sent).toEqual([])
})

test("an email that is not one bare address throws, and no error quotes the address", async () => {
  const list = ["ada@example.com", "eve@evil.example"]
  for (const email of [
    list,
    undefined,
    "",
    "ada",
    "Ada <ada@example.com>",
    "a@x.dev, b@x.dev",
    '"ada"@x.dev',
    "a\n@x.dev",
  ]) {
    const error = await failure(sendAuthLink(event("/"), { purpose: "magic-link", email: email as string }))
    expect(error).toBeInstanceOf(DiagnosticError)
    expect(error!.message).toBe(
      diagnostic({ code: "HAMUR_E5130", message: "sendAuthLink email must be one bare address" }, {}),
    )
  }
  expect(sent).toEqual([])
  refuse = ({ to }) => new TypeError(`sendMail to[0] ${JSON.stringify(to)} is not an address`)
  const error = await failure(sendAuthLink(event("/"), { purpose: "magic-link", email: "ada..b@example.com" }))
  expect(error!.message).toBe('sendMail to[0] {"address":"<email>"} is not an address')
  expect(error!.stack).not.toContain("ada..b@example.com")
})

test("an error that quotes the link loses the token, in the message and in its cause", async () => {
  let token = ""
  refuse = ({ props }) => {
    token = new URL(props!.url).searchParams.get("token")!
    return new Error("Mail failed", { cause: new Error(`554 refused ${props!.url}`) })
  }
  const send = () => failure(sendAuthLink(event("/"), { purpose: "verify-email", email: "ada@example.com" }))
  const hidden = (await send())!
  expect([hidden.message, hidden.cause]).toEqual(["Mail failed", undefined])
  refuse = ({ props }) => {
    token = new URL(props!.url).searchParams.get("token")!
    return new Error(`554 refused ${props!.url}`)
  }
  const quoted = (await send())!
  expect(quoted.message).toBe("554 refused https://acme.dev/auth/verify-email?token=<token>")
  expect(`${quoted.stack}`).not.toContain(token)
  const plain = new Error("no connection")
  refuse = () => plain
  expect(await send()).toBe(plain)
})

test("the English link alone keeps the same HTML and subject", async () => {
  setSystemTime(new Date("2026-01-02T03:04:00Z"))
  try {
    await sendAuthLink(event("/"), { purpose: "magic-link", email: "ada@example.com" })
    const { html, subject } = sent[0]!
    expect(subject).toBe("Sign in to acme.dev")
    expect(html!.replace(/\?token=[\w.-]+/, "?token=TOKEN")).toBe(
      '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head><body><p>Use this link to sign in to acme.dev:</p><p><a href="https://acme.dev/auth/magic-link?token=TOKEN">Sign in</a></p><p>The link works once, until 2026-01-02 03:19 UTC. If you did not ask for it, ignore this email.</p></body></html>',
    )
  } finally {
    setSystemTime()
  }
})

test("the English body offers the digits after the link and only names the link's expiry", async () => {
  const options = { purpose: "magic-link" as const, email: "ada@example.com", code: "042917" }
  expect(await sendAuthLink(event("/"), options)).toBeUndefined()
  const { html, subject } = sent[0]!
  expect(subject).toBe("Sign in to acme.dev")
  expect(html).toMatch(
    /Sign in<\/a><\/p><p>Or enter this code on the page that asked for it: 042917<\/p><p>The link and the code each work once\. The link works until \d{4}-\d\d-\d\d \d\d:\d\d UTC\. If you did not ask for this, ignore this email\.<\/p>/,
  )
})

test("a template gets the code separately from the token", async () => {
  const options = { purpose: "verify-email" as const, email: "ada@example.com", code: "042917" }
  await sendAuthLink(event("/"), options)
  expect(sent[0]!.props).toMatchObject({ code: options.code })
  expect(sent[0]!.subject).not.toContain(options.code)
})

test("only six digits as text can be mailed", async () => {
  for (const code of [123456, null, "", "12345", "1234567", "123-456", "123 456", "12345a", "123456\n"]) {
    const options = { purpose: "magic-link" as const, email: "ada@example.com", code: code as string }
    await expect(sendAuthLink(event("/"), options)).rejects.toMatchObject({
      code: "HAMUR_E5130",
      text: "sendAuthLink code must be six digits, as createAuthCode returns it",
    })
  }
  expect(sent).toHaveLength(0)
})

test("send failures omit the code, even when quoted in a cause or stack", async () => {
  const options = { purpose: "magic-link" as const, email: "ada@example.com", code: "042917" }
  const quoted = new Error("refused 042917 for ada@example.com")
  const stack = new Error("Mail failed")
  stack.stack = "042917"
  for (const cause of [
    quoted,
    new Error("Mail failed", { cause: quoted }),
    new Error("Mail failed", { cause: quoted.message }),
    stack,
  ]) {
    refuse = () => cause
    const error = (await failure(sendAuthLink(event("/"), options)))!
    expect(error.message).toBe(cause === quoted ? "refused <code> for <email>" : "Mail failed")
    expect(error.cause).toBeUndefined()
    expect(error.stack).not.toContain(options.code)
  }
})

test("the link and the code each keep their own lifetime", async () => {
  const { mountStorage, unmountStorage } = await import("hamur/server")
  const { memoryDriver } = await import("../../../hamur/src/server/storage/drivers/memory.ts")
  const { createAuthCode, consumeAuthCode } = await import("./code.ts")
  const { consumeAuthToken } = await import("./token.ts")
  const at = event("/")
  const purpose = "magic-link"
  const email = "ada@example.com"
  mountStorage("session", memoryDriver())
  try {
    for (const ttl of [60, 1800]) {
      const start = Date.now()
      setSystemTime(new Date(start))
      const { id, code } = await createAuthCode(at, { purpose, ttl, data: { email } })
      await sendAuthLink(at, { purpose, email, code })
      const token = /\?token=([\w.-]+)/.exec(sent.at(-1)!.html!)![1]!
      setSystemTime(new Date(start + Math.min(ttl, 900) * 1000))
      if (ttl < 900) {
        await expect(consumeAuthCode(at, { id, code, purpose })).rejects.toMatchObject({ status: 400 })
        expect(await consumeAuthToken(at, token, purpose)).toMatchObject({ email })
      } else {
        await expect(consumeAuthToken(at, token, purpose)).rejects.toMatchObject({ status: 400 })
        expect(await consumeAuthCode(at, { id, code, purpose })).toEqual({ email })
      }
    }
  } finally {
    setSystemTime()
    await unmountStorage("session")
  }
})
