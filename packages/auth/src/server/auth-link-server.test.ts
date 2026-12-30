import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { mkdir, rename } from "node:fs/promises"
import { join } from "node:path"
import { build } from "../../../hamur/src/build/build.ts"
import { createContext } from "../../../hamur/src/build/context.ts"
import { clearSentMail, sentMail, type MailRecord } from "../../../mail/src/test.ts"
import { createApp, linkPackages, serveOutput, type FakeApp, type ServedOutput } from "../../../../tests/utils/app.ts"
import { unsealFor } from "hamur/server/internal"
import { diagnostic } from "hamur/kit"

const DEFINE_CONFIG = JSON.stringify(join(import.meta.dir, "../../../hamur/src/config/use.ts"))

const TIMEOUT = 120_000
const KEY = Buffer.from(new Uint8Array(32).fill(9)).toString("base64url")
const SAMPLES = new URL("../../../../apps/web/samples/auth/", import.meta.url)
const PURPOSES = ["magic-link", "verify-email", "password-reset"] as const
const PAGES = {
  "magic-link": ["/auth/magic-link", "Sign in to Acme"],
  "verify-email": ["/auth/verify-email", "Confirm your email"],
  "password-reset": ["/auth/reset-password", "Reset your password"],
} as const

const LINKS = `import { consumeAuthToken, sendAuthLink } from "@hamur/auth/server";
import { defineHandler } from "hamur/server";
export const sendLink = defineHandler({
  route: "/link/send",
  method: "POST",
  raw: true,
  handler: async (_, { event }) => {
    await sendAuthLink(event, await event.request.json());
    return { sent: true };
  },
});
export const openLink = defineHandler({
  route: "/link/open",
  method: "POST",
  raw: true,
  handler: async (_, { event }) => {
    const { token, purpose } = await event.request.json();
    return consumeAuthToken(event, token, purpose);
  },
});
`

const USERS = `import { defineHandler } from "hamur/server";
import { saveUser } from "./users.ts";
export const setUser = defineHandler({
  route: "/user",
  method: "POST",
  raw: true,
  handler: async (_, { event }) => {
    await saveUser(await event.request.json());
    return { saved: true };
  },
});
`

async function appOf(modules: string, files: Record<string, string>): Promise<FakeApp> {
  const app = await createApp(
    { "app/pages/index.ts": `export default () => "home";`, ...files },
    `import auth from "@hamur/auth";
import mail from "@hamur/mail";
import { defineConfig } from ${DEFINE_CONFIG}\nexport default defineConfig(() => ({ framework: "fake", preset: "bun", server: { requestIP: { xForwardedFor: true } }, use: [${modules
      .split(", ")
      .map((name) => (name === "mail" ? `mail({ from: "hello@acme.dev" })` : `${name}()`))
      .join(", ")}], app: { baseURL: "/base/" }, site: { url: "https://acme.dev", name: "Acme" } }));`,
  )
  await linkPackages(app.root)
  return app
}

describe("sendAuthLink in a built app", () => {
  let app: FakeApp
  let server: ServedOutput
  let outbox: { dir: string }

  beforeAll(async () => {
    const sample = (name: string) => Bun.file(new URL(name, SAMPLES)).text()
    app = await appOf("auth, mail", {
      "server/index.ts": `export { openLink, sendLink } from "./links.ts";
export { setUser } from "./seed.ts";
export { login, register } from "./login.ts";
export { verifyEmail } from "./verify-email.ts";
export { sendLink as sendCustomLink } from "./magic-link.ts";
export { requestReset, resetPassword } from "./password-reset.ts";
export { requestSignInLink, signInWithLink } from "./sign-in-link.ts";
export { requestSignInCode, signInWithCode } from "./sign-in-code.ts";
export { requestLinkAndCode } from "./link-and-code.ts";
import { defineServer } from "hamur/server";
import reject from "./reject.ts";
export default defineServer({ plugins: [reject] });
`,
      "server/sign-in-link.ts": await sample("sign-in-link.ts"),
      "server/totp.ts": await sample("totp.ts"),
      "server/login.ts": await sample("login.ts"),
      "forms/server/utils/schema.ts": await sample("../forms/server/utils/schema.ts"),
      "server/verify-email.ts": await sample("verify-email.ts"),
      "server/magic-link.ts": await sample("magic-link.ts"),
      "server/mailer.ts": await sample("mailer.ts"),
      "server/links.ts": LINKS,
      "server/seed.ts": USERS,
      "server/users.ts":
        (await sample("users.ts")) +
        `
const fold = (text) => text.normalize("NFKD").replace(/\\p{M}/gu, "");
records.get = (address) => [...records.values()].find(user => fold(normalizeEmail(user.email)) === fold(address));
`,
      "server/email-input.ts": await sample("email-input.ts"),
      "server/attempts.ts": await sample("attempts.ts"),
      "server/reject.ts": `import { definePlugin } from "hamur/server";
export default definePlugin(({ hooks }) => {
  hooks.hook("mail:beforeSend", message => {
    if (message.to[0].address === "fail@example.com") throw new Error("refused fail@example.com " + message.html);
  });
});`,
      "server/code-limits.ts": await sample("code-limits.ts"),
      "server/link-and-code.ts": await sample("link-and-code.ts"),
      "server/sign-in-code.ts": await sample("sign-in-code.ts"),
      "server/password-reset.ts": await sample("password-reset.ts"),
    })
    outbox = { dir: join(app.root, ".hamur/mail") }
    await build(await createContext({ rootDir: app.root }))
    server = await serveOutput(app.root, "bun", { HAMUR_KEY: KEY })
  }, TIMEOUT)
  afterAll(async () => {
    await server?.stop()
    await app?.cleanup()
  })
  beforeEach(() => clearSentMail(outbox))

  const post = (path: string, body: unknown, visitor = "127.0.0.1") =>
    fetch(`${server.origin}/base${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": visitor },
      body: JSON.stringify(body),
    })

  const linkOf = (mail: MailRecord): URL => new URL(/<a href="([^"]+)"/.exec(mail.html)![1]!)

  async function nextMail(): Promise<MailRecord> {
    for (let left = 200; left > 0; left--) {
      const [mail] = await sentMail(outbox).catch(() => [])
      if (mail) return mail
      await Bun.sleep(25)
    }
    throw new Error(`no mail was sent\n${server.output()}`)
  }

  for (const purpose of PURPOSES) {
    test(`${purpose} mails a link whose token opens once, for that purpose only`, async () => {
      const options = { purpose, email: "ada@example.com", data: { userId: "u1" }, next: "/account" }
      expect((await post("/link/send", options)).status).toBe(200)
      const mail = await nextMail()
      const url = linkOf(mail)
      const [page, subject] = PAGES[purpose]
      expect([mail.to, mail.subject]).toEqual([["ada@example.com"], subject])
      expect(url.origin + url.pathname).toBe(`https://acme.dev/base${page}`)
      const token = url.searchParams.get("token")!
      for (const other of PURPOSES.filter((name) => name !== purpose))
        expect((await post("/link/open", { token, purpose: other })).status).toBe(400)
      const opened = await post("/link/open", { token, purpose })
      expect([opened.status, await opened.json()]).toEqual([
        200,
        { email: "ada@example.com", data: { userId: "u1" }, next: "/account" },
      ])
      expect((await post("/link/open", { token, purpose })).status).toBe(400)
      expect(server.output()).not.toContain(token)
    })
  }

  test("a next of https://evil.example and a list of addresses throw, and nothing is sent", async () => {
    const options = { purpose: "magic-link", email: "ada@example.com" }
    expect((await post("/link/send", { ...options, next: "https://evil.example" })).status).toBe(500)
    expect((await post("/link/send", { ...options, email: ["ada@example.com", "eve@evil.example"] })).status).toBe(500)
    expect(await sentMail(outbox)).toEqual([])
  })

  test("the code recipe returns the same shape for any address and asks for the second factor", async () => {
    const email = "ana@example.com"
    const request = async (email: string) => {
      const response = await post("/auth/sign-in-code", { email })
      expect(response.status).toBe(200)
      const answer = (await response.json()) as { id: string }
      expect(answer).toEqual({ id: expect.any(String) })
      return answer.id
    }
    const unknown = await request("eve@example.com")
    await post("/user", { id: "ana", email, name: "Ana", role: "member", handle: "a", totpSecret: "sealed" })
    const id = await request(" ANA@example.com ")
    expect(unknown.length).toBe(id.length)
    const mail = await nextMail()
    expect(mail.to).toEqual([email])
    const code = /code is (\d{6})/.exec(mail.text)![1]!
    expect(mail.subject).not.toContain(code)
    expect(mail.text).not.toContain(id)
    const consume = (id: string, code: unknown) => post("/auth/sign-in-code/consume", { id, code })
    const accepted = await consume(id, code)
    expect(await accepted.json()).toEqual({ ticket: expect.any(String) })
    expect(accepted.headers.has("set-cookie")).toBe(false)
    for (const response of [await consume(id, code), await consume(unknown, "bad"), await consume("bad", code)]) {
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ message: "Invalid or expired code" })
    }
    for (const value of [email, code, id]) expect(server.output()).not.toContain(value)
    expect(await sentMail(outbox)).toHaveLength(1)
  })

  test("the code recipe counts visitors first and the same normalized email across visitors", async () => {
    const request = async (visitor: number, email: string) => {
      const response = await fetch(`${server.origin}/base/auth/sign-in-code`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": `192.0.2.${visitor}` },
        body: JSON.stringify({ email }),
      })
      await response.text()
      return [response.status, response.headers.get("ratelimit-limit")]
    }
    // Even across a window boundary, eleven requests exceed five and forty-one exceed twenty.
    const visitor = []
    for (let n = 0; n < 11; n++) visitor.push(await request(1, `guest${n}@example.com`))
    expect(visitor).toContainEqual([429, "5"])
    const address = []
    for (let n = 0; n < 41; n++) address.push(await request(n + 2, `${" ".repeat(n)}BOB@example.com`))
    expect(address.slice(0, 20)).toEqual(Array(20).fill([200, "20"]))
    expect(address).toContainEqual([429, "20"])
  })

  for (const first of ["link", "code"]) {
    test(`one mail lets the user sign in once each way, starting with the ${first}`, async () => {
      const email = "Kim@Example.com"
      await post("/user", { id: "kim", email, name: "Kim", role: "member", handle: "k" })
      const { id } = (await (await post("/auth/sign-in", { email: email.toLowerCase() })).json()) as { id: string }
      const mail = await nextMail()
      const token = linkOf(mail).searchParams.get("token")!
      const code = /asked for it: (\d{6})/.exec(mail.html)![1]!
      expect(mail.subject).not.toContain(code)
      expect(mail.html).not.toContain(id)
      const link = () => post("/auth/sign-in-link/consume", { token })
      const digits = () => post("/auth/sign-in-code/consume", { id, code })
      for (const signIn of first === "link" ? [link, digits] : [digits, link]) {
        const response = await signIn()
        expect(await response.json()).toEqual({ next: "/account" })
        expect(response.headers.has("set-cookie")).toBe(true)
        expect((await signIn()).status).toBe(400)
      }
    })
  }

  test("login and registration use the normalized address even if the store ignores accents and width", async () => {
    const password = "a long password"
    const register = (email: string) => post("/auth/register", { email, password })
    expect((await register("Jo@Example.com")).status).toBe(200)
    expect((await register(" jo@example.com ")).status).toBe(409)
    for (const email of ["jo@exämple.com", "jo@ｅxample.com"]) {
      const response = await post("/auth/login", { email, password })
      expect(response.status).toBe(401)
      expect(response.headers.has("set-cookie")).toBe(false)
    }
    expect((await post("/auth/login", { email: " jo@example.com ", password })).status).toBe(200)
  })

  const ada = { id: "ada", email: " Ada@Example.com ", name: "Ada", role: "member", handle: "ada" }

  for (const [purpose, route] of [
    ["magic-link", "/auth/sign-in-link/consume"],
    ["verify-email", "/auth/verify"],
  ] as const)
    test(`${purpose} checks both the normalized address and the original user id`, async () => {
      await post("/user", ada)
      for (const [email, data, status] of [
        ["ada@example.com", "ada", 200],
        ["ada@example.com", "another", 400],
        ["ada@exämple.com", "ada", 400],
      ] as const) {
        await clearSentMail(outbox)
        await post("/link/send", { email, purpose, data })
        const token = linkOf(await nextMail()).searchParams.get("token")
        expect((await post(route, { token })).status).toBe(status)
      }
    })

  for (const route of ["/auth/sign-in-link", "/auth/reset/send"]) {
    test(`${route} sends only to the stored address`, async () => {
      await post("/user", ada)
      for (const email of ["ada@exämple.com", "ada@ｅxample.com", " ada@example.com "])
        expect((await post(route, { email })).status).toBe(200)
      expect((await nextMail()).to).toEqual(["Ada@example.com"])
      expect(await sentMail(outbox)).toHaveLength(1)
    })
  }

  for (const route of [
    "/auth/sign-in-link",
    "/auth/reset/send",
    "/auth/link/send",
    "/auth/sign-in-code",
    "/auth/sign-in",
  ]) {
    test(`${route} requires a text address of at most 254 characters`, async () => {
      for (const body of [null, {}, { email: { toString: 1 } }, { email: "x".repeat(255) }]) {
        const response = await post(route, body, "192.0.2.81")
        expect(response.status).toBe(400)
        expect(await response.json()).toMatchObject({ message: "Validation failed" })
      }
      expect((await post(route, { email: "x".repeat(254) }, "192.0.2.81")).status).toBe(200)
    })
  }

  test("a reset link cannot change the password of a different spelling returned by the store", async () => {
    await post("/user", { id: "eli", email: "eli@example.com", passwordHash: "original" })
    await post("/link/send", { purpose: "password-reset", email: "eli@exämple.com", data: "original" })
    const token = linkOf(await nextMail()).searchParams.get("token")
    expect((await post("/auth/reset", { token, password: "another password" })).status).toBe(400)
  })

  const digitsOf = async (id: string) =>
    (await unsealFor<{ code: string }>(id, { purpose: "hamur-auth-code:magic-link", password: KEY }))!.code

  for (const route of ["/auth/sign-in-code", "/auth/sign-in"]) {
    test(`${route} checks the address before mailing and signing in, even on a store that folds accents and width`, async () => {
      const email = "Kay@example.com"
      await post("/user", { id: "kay", email: " " + email + " ", name: "Kay", role: "member", handle: "kay" })
      const request = async (email: string) => {
        const response = await post(route, { email }, "192.0.2.80")
        expect(response.status).toBe(200)
        return ((await response.json()) as { id: string }).id
      }
      const answers = []
      for (const spelling of ["kay@exämple.com", "kay@ｅxample.com"]) {
        const id = await request(spelling)
        const response = await post("/auth/sign-in-code/consume", { id, code: await digitsOf(id) })
        answers.push([response.status, response.headers.has("set-cookie")])
      }
      await request(" KAY@example.com ")
      const mail = await nextMail()
      expect([answers, mail.to, (await sentMail(outbox)).length]).toEqual([
        [
          [400, false],
          [400, false],
        ],
        [email],
        1,
      ])
    })
  }

  test("missing, non-text or oversized code fields give the usual input error", async () => {
    for (const body of [
      null,
      {},
      { id: 1, code: "012345" },
      { id: "x", code: null },
      { id: "x".repeat(4097), code: "123456" },
      { id: "x", code: "0".repeat(255) },
    ]) {
      const response = await post("/auth/sign-in-code/consume", body)
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ message: "Validation failed" })
    }
  })

  test("a failed delivery reports neither the recipient nor the digits quoted by the mailer", async () => {
    const start = server.output().length
    const email = "fail@example.com"
    await post("/user", { id: "fail", email })
    const response = await post("/auth/sign-in-code", { email }, "192.0.2.82")
    const { id } = (await response.json()) as { id: string }
    const code = await digitsOf(id)
    for (let left = 200; left > 0 && !server.output().slice(start).includes('"phase":"after"'); left--)
      await Bun.sleep(10)
    const log = server.output().slice(start)
    expect(log).toContain('"phase":"after"')
    expect(log.includes(email) || log.includes(code)).toBe(false)
    expect(log).toContain("The sign-in mail was not sent")
  })

  test("the password-reset recipe sets a password once, and refuses a link after the password changed", async () => {
    const user = { id: "u1", email: "ada@example.com", name: "Ada", role: "member", handle: "h" }
    const reset = (token: string) => post("/auth/reset", { token, password: "correct horse battery" })
    const request = async (email = user.email) => {
      await clearSentMail(outbox)
      expect((await post("/auth/reset/send", { email })).status).toBe(200)
      const mail = await nextMail()
      expect(mail.to).toEqual([user.email])
      return linkOf(mail).searchParams.get("token")!
    }
    await post("/user", { ...user, passwordHash: "hash-before-the-change" })
    const used = await request(" ADA@example.com ")
    expect((await reset(used)).status).toBe(200)
    expect((await reset(used)).status).toBe(400)
    const stale = await request()
    await post("/user", { ...user, passwordHash: "hash-changed-by-another-path" })
    expect((await reset(stale)).status).toBe(400)
    const links = [await request(), await request()]
    const together = await Promise.all(links.map(reset))
    expect(together.map((response) => response.status).sort()).toEqual([200, 400])
  })

  test("the recipe's rate limit counts one address however it is padded", async () => {
    const statuses: number[] = []
    // 5 a minute: eleven requests pass the limit even when they span two windows
    for (let pad = 0; pad < 11; pad++)
      statuses.push((await post("/auth/reset/send", { email: `${" ".repeat(pad)}bob@example.com` })).status)
    expect(statuses).toContain(429)
  })
})

describe("without mail() in use", () => {
  const apps: FakeApp[] = []
  afterEach(async () => {
    for (const app of apps.splice(0)) await app.cleanup()
  })

  test(
    "a layer's own @hamur/mail is found, though the app's root does not resolve it",
    async () => {
      const app = await createApp(
        {
          "app/pages/index.ts": `export default () => "home";`,
          "layers/base/hamur.config.ts": `import { defineConfig } from "hamur";\nimport mail from "@hamur/mail";\nexport default defineConfig(() => ({ use: [mail({ from: "hello@acme.dev" })] }));`,
        },
        `import auth from "@hamur/auth";
import base from "./layers/base/hamur.config.ts";

import { defineConfig } from ${DEFINE_CONFIG}\nexport default defineConfig(() => ({ framework: "fake", preset: "bun", use: [base(), auth()], site: { url: "https://acme.dev" } }));`,
      )
      apps.push(app)
      await linkPackages(app.root)
      const own = join(app.root, "layers/base/node_modules/@hamur")
      await mkdir(own, { recursive: true })
      await rename(join(app.root, "node_modules/@hamur/mail"), join(own, "mail"))
      const hamur = await createContext({ rootDir: app.root })
      expect(await hamur.vfs.source("#hamur/auth/email", "server")).toMatch(
        /loadMail = \(\) => import\(".*mail\/src\/server\/index\.ts"\)/,
      )
    },
    TIMEOUT,
  )

  test(
    "a server file that imports sendAuthLink fails the build",
    async () => {
      const app = await appOf("auth", {
        "server/index.ts": `export { openLink, sendLink } from "./links.ts";\n`,
        "server/links.ts": LINKS,
      })
      apps.push(app)
      const message = await createContext({ rootDir: app.root })
        .then(build)
        .then(
          () => "",
          (error: Error) => error.message,
        )
      expect(message).toBe(
        diagnostic({ code: "HAMUR_E5107", message: "@hamur/auth: sendAuthLink needs mail() in use" }, {}),
      )
    },
    TIMEOUT,
  )
})
