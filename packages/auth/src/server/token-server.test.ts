import { join } from "node:path"
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test"
import { build } from "../../../hamur/src/build/build.ts"
import { createContext } from "../../../hamur/src/build/context.ts"
import { createApp, linkPackages, serveOutput, type ServedOutput, type FakeApp } from "../../../../tests/utils/app.ts"
import { diagnostic } from "hamur/kit"
import { env } from "hamur"
import { cloudflareKV, redis } from "hamur/storage"

const DEFINE_CONFIG = JSON.stringify(join(import.meta.dir, "../../../hamur/src/config/use.ts"))

const TIMEOUT = 120_000
const KEY = Buffer.from(new Uint8Array(32).fill(9)).toString("base64url")

const SESSION_ENV = `import { defineEnv } from "hamur";\nexport default defineEnv({ SESSION_KEY: { default: "" } });\n`

const FILES: Record<string, string> = {
  "app/pages/index.ts": `export default () => "home";`,
  "server/index.ts": `import { defineServer } from "hamur/server";\nexport { issue, verify, links, signed } from "./tokens.ts";\nexport default defineServer({});\n`,
  "server/tokens.ts": `import { consumeAuthToken, createAuthToken } from "@hamur/auth/server";
import { defineHandler, signURL, verifySignedURL, useSiteConfig } from "hamur/server";
export const links = defineHandler({
  route: "/links", method: "POST", raw: true,
  async handler(_, { event }) {
    const target = event.url.searchParams.has("toB") ? { tenant: "b" } : {}
    const userId = "1"
    return {
      token: await createAuthToken(event, { purpose: "verify-email", data: { userId }, ...target }),
      path: await signURL("/signed?id=" + userId, target),
    }
  },
})
export const signed = defineHandler({
  route: "/signed", method: "GET", raw: true,
  async handler(_, { event }) {
    await verifySignedURL(event)
    return { tenant: useSiteConfig(event).tenant, userId: event.url.searchParams.get("id") }
  },
})
export const issue = defineHandler({ route: "/token/issue", method: "POST", raw: true, handler: async (input, { event }) => ({ token: await createAuthToken(event, { purpose: "verify-email", data: { userId: "u1", email: "ada@example.com" } }) }) });
export const verify = defineHandler({ route: "/token/verify", method: "POST", raw: true, handler: async (input, { event }) => consumeAuthToken(event, new URL(event.request.url).searchParams.get("token") ?? "", "verify-email") });
`,
}

const apps: FakeApp[] = []
afterEach(async () => {
  for (const app of apps.splice(0)) await app.cleanup()
})

async function builtApp(config: string): Promise<FakeApp> {
  const app = await createApp(
    { ...FILES, "app/env.ts": SESSION_ENV },
    `import auth from "@hamur/auth";
import { defineConfig } from ${DEFINE_CONFIG}\nexport default defineConfig(() => ({ framework: "fake", use: [auth()], ${config} }));`,
  )
  await linkPackages(app.root)
  await build(await createContext({ rootDir: app.root }))
  return app
}

async function buildError(config: string): Promise<string> {
  const app = await createApp(
    { ...FILES, "app/env.ts": SESSION_ENV },
    `import auth from "@hamur/auth";

import { defineConfig } from ${DEFINE_CONFIG}\nexport default defineConfig(() => ({ framework: "fake", use: [auth()], ${config} }));`,
  )
  apps.push(app)
  await linkPackages(app.root)
  return createContext({ rootDir: app.root })
    .then(build)
    .then(
      () => "",
      (error: Error) => error.message,
    )
}

const jsonLines = (text: string) =>
  text
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line) as { level: string; msg: string })

describe("single-use tokens in a built node server with the fs session mount", () => {
  let app: FakeApp
  let server: ServedOutput
  beforeAll(async () => {
    app = await builtApp(`preset: "node"`)
    server = await serveOutput(app.root, "node", { HAMUR_KEY: KEY })
  }, TIMEOUT)
  afterAll(async () => {
    await server?.stop()
    await app?.cleanup()
  })

  describe("links for user 1 on each site", () => {
    let sites: FakeApp
    let multi: ServedOutput
    beforeAll(async () => {
      sites = await builtApp(
        `preset:"node",site:{url:"https://base.test",tenants:[{id:"a",hosts:["a.test","alias.test"],url:"https://a.test"},{id:"b",hosts:["b.test"],url:"https://b.test"}]}`,
      )
      multi = await serveOutput(sites.root, "node", { HAMUR_KEY: KEY })
    }, TIMEOUT)
    afterAll(async () => {
      await multi?.stop()
      await sites?.cleanup()
    })
    const request = (host: string, path: string, origin = multi.origin) =>
      fetch(origin + path, {
        method: path.startsWith("/signed") ? "GET" : "POST",
        headers: { host, accept: "application/json" },
      })
    const links = async (host: string, path = "/links", origin = multi.origin) =>
      (await (await request(host, path, origin)).json()) as { token: string; path: string }
    const verify = (host: string, token: string) => request(host, "/token/verify?token=" + encodeURIComponent(token))
    test("a token is spent only by the tenant it names", async () => {
      const { token } = await links("a.test")
      const other = await verify("b.test", token)
      expect(other.status).toBe(400)
      expect(await other.json()).toMatchObject({ message: "Token expired or already used" })
      expect(await (await verify("a.test", token)).json()).toEqual({ userId: "1" })
      expect((await verify("a.test", token)).status).toBe(400)
    })
    test("a signed URL opens on both hosts of its tenant", async () => {
      const { path } = await links("a.test")
      expect(await (await request("alias.test", path)).json()).toEqual({ tenant: "a", userId: "1" })
      const other = await request("b.test", path)
      expect(other.status).toBe(403)
      expect(await other.json()).toMatchObject({ message: "Invalid or expired link" })
    })
    test("the issuer can name a different destination tenant", async () => {
      const { token, path } = await links("base.test", "/links?toB")
      expect(await (await verify("b.test", token)).json()).toEqual({ userId: "1" })
      expect(await (await request("b.test", path)).json()).toEqual({ tenant: "b", userId: "1" })
      expect((await request("base.test", path)).status).toBe(403)
    })
    test("a tenant app requires a tenant even on its base site", async () => {
      const { token, path } = await links("base.test", "/links", server.origin)
      const signed = await request("base.test", path)
      const auth = await verify("base.test", token)
      expect([signed.status, auth.status]).toEqual([403, 400])
    })
  })
  const post = (path: string) => fetch(`${server.origin}${path}`, { method: "POST" })

  test("the start logs the one-process warning once, as a JSON line", () => {
    const warnings = jsonLines(server.output()).filter(
      (line) => line.level === "warn" && line.msg.startsWith("HAMUR_W5106 @hamur/auth: single-use"),
    )
    expect(warnings.map((line) => line.msg)).toEqual([
      diagnostic(
        {
          code: "HAMUR_W5106",
          message:
            '@hamur/auth: single-use tokens and challenges count on the "session" mount (fs) in this process only; run one process, or mount storage.session on redis, db or sqlite',
        },
        {},
      ),
    ])
  })

  test("a token verifies once; the replay answers 400 Token expired or already used", async () => {
    const { token } = (await (await post("/token/issue")).json()) as { token: string }
    const first = await post(`/token/verify?token=${encodeURIComponent(token)}`)
    expect([first.status, await first.json()]).toEqual([200, { userId: "u1", email: "ada@example.com" }])
    const replay = await post(`/token/verify?token=${encodeURIComponent(token)}`)
    expect([replay.status, ((await replay.json()) as { message?: string }).message]).toEqual([
      400,
      "Token expired or already used",
    ])
  })
})

test(
  "the session mount must give an atomic increment: a cloudflare build with the KV mount, an encrypted redis mount and a vercel build without a mount fail",
  async () => {
    expect(
      await buildError(
        `preset: "cloudflare", storage: ${JSON.stringify({ session: cloudflareKV({ binding: "SESSION" }) })}`,
      ),
    ).toBe(
      diagnostic(
        {
          code: "HAMUR_E5103",
          message:
            '@hamur/auth: consumeAuthToken needs an atomic increment for single-use tokens; the "session" mount uses cloudflare-kv on the cloudflare preset; set storage.session to dbStorage({{}}) of @hamur/db/storage, or to redis, planetscale or sqlite of hamur/storage',
        },
        {},
      ),
    )
    expect(
      await buildError(
        `preset: "bun", storage: ${JSON.stringify({ session: redis({ url: "redis://127.0.0.1:6379", encrypt: env("SESSION_KEY") }) })}`,
      ),
    ).toBe(
      diagnostic(
        {
          code: "HAMUR_E5103",
          message:
            '@hamur/auth: consumeAuthToken needs an atomic increment for single-use tokens; the "session" mount has encrypt, whose increment is not atomic; set storage.session to dbStorage({{}}) of @hamur/db/storage, or to redis, planetscale or sqlite of hamur/storage',
        },
        {},
      ),
    )
    expect(await buildError(`preset: "vercel"`)).toBe(
      diagnostic(
        {
          code: "HAMUR_E5122",
          message:
            "@hamur/auth: consumeAuthToken needs the session storage mount for single-use tokens; set storage.session",
        },
        {},
      ),
    )
  },
  TIMEOUT,
)
