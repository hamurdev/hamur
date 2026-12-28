import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { join } from "node:path"
import { createApp, serveOutput, type FakeApp, type ServedOutput } from "../../../../tests/utils/app.ts"
import { build } from "../build/build.ts"
import { createContext } from "../build/context.ts"

const DEFINE_CONFIG = JSON.stringify(join(import.meta.dir, "../config/use.ts"))

for (const preset of ["bun", "node"] as const) {
  describe(`a relative proxy on ${preset}`, () => {
    let app: FakeApp
    let served: ServedOutput

    beforeAll(async () => {
      app = await createApp(
        {
          "app/pages/index.ts": 'export default () => "home"',
          "public/x/file.txt": "from public",
          "/x/form": "export default async (event) => new Response(await event.request.text())",
          "/x/own": 'export default (event) => Response.json([event.url.search, event.request.headers.get("host")])',
          "/x/go": 'export default () => new Response("app handler")',
          "/x/headers": `export default ({ request }) => {
            const headers = new Headers({ connection: "x-hop", "x-hop": "one" })
            headers.append("set-cookie", "a=1")
            headers.append("set-cookie", "b=2")
            return Response.json(["cookie", "authorization", "x-hop"].map(name => request.headers.get(name)), { status: 201, headers })
          }`,
        },
        `import { defineConfig } from ${DEFINE_CONFIG}
        export default defineConfig(() => ({ framework: "fake", preset: "${preset}", routeRules: {
          "/p/**": { proxy: "/x/**" },
          "/x/form": [{ when: { has: [{ type: "host", value: "127[.]0[.]0[.]1" }] }, headers: { "x-site": "own" } }],
          "/x/go": { redirect: { to: "/else", status: 307 } }
        } }))`,
      )
      await build(await createContext({ rootDir: app.root }))
      served = await serveOutput(app.root, preset)
    }, 60_000)

    afterAll(async () => {
      await served?.stop()
      await app?.cleanup()
    })

    test("the target's redirect reaches the caller with its status and location", async () => {
      const answer = await fetch(served.origin + "/p/go", { redirect: "manual" })
      expect([answer.status, answer.headers.get("location")]).toEqual([307, "/else"])
    })

    test("the target serves a public file", async () => {
      expect(await (await fetch(served.origin + "/p/file.txt")).text()).toBe("from public")
    })

    test("cookies and credentials pass through and connection headers stay on their hop", async () => {
      const answer = await fetch(served.origin + "/p/headers", {
        headers: { cookie: "theme=dark", authorization: "Bearer token", connection: "x-hop", "x-hop": "two" },
      })
      expect(answer.status).toBe(201)
      expect(await answer.json()).toEqual(["theme=dark", "Bearer token", null])
      expect(answer.headers.getSetCookie()).toEqual(["a=1", "b=2"])
      expect(answer.headers.get("x-hop")).toBeNull()
    })

    test("a same-origin form reaches the target under its own host rules", async () => {
      const answer = await fetch(served.origin + "/p/form", {
        method: "POST",
        headers: { origin: served.origin, "content-type": "text/plain" },
        body: "sent",
      })
      expect([answer.status, answer.headers.get("x-site"), await answer.text()]).toEqual([200, "own", "sent"])
    })

    test("a relative target is answered in process", async () => {
      const answer = await fetch(served.origin + "/p/own?q=1")
      expect(await answer.json()).toEqual(["?q=1", null])
    })
  })
}
