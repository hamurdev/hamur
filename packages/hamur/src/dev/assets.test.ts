import { expect, test } from "bun:test"
import { symlink, unlink } from "node:fs/promises"
import { join } from "node:path"
import { createApp } from "../../../../tests/utils/app.ts"
import { checkBrowserFile } from "../build/import-guard.ts"
import { createContext } from "../build/context.ts"
import { createDevAssets } from "./assets.ts"

test("an asset with a space and a percent sign in its name is served at its URL", async () => {
  const app = await createApp({
    "app/pages/index.ts": `export default () => "home";`,
    "app/assets/50% a%20b.txt": "asset",
  })
  try {
    const hamur = await createContext({ rootDir: app.root, dev: true })
    const assets = createDevAssets(hamur)
    const url = await assets.url(checkBrowserFile(hamur, join(app.root, "app/assets/50% a%20b.txt")))
    expect(url).toMatch(/\/50%25 a%2520b-[0-9a-f]+\.txt$/)
    const request = new Request(new URL(url, "http://localhost"))
    expect(request.url).toMatch(/\/50%25%20a%2520b-[0-9a-f]+\.txt$/)
    const response = await assets.serve(request)
    expect(await response?.text()).toBe("asset")
  } finally {
    await app.cleanup()
  }
})

test("a server component can serve an adjacent asset", async () => {
  const app = await createApp({ "app/server/badge.svg": "<svg/>", "app/pages/index.ts": 'export default () => ""' })
  try {
    const hamur = await createContext({ rootDir: app.root, dev: true })
    const assets = createDevAssets(hamur)
    const url = await assets.serverUrl(
      checkBrowserFile(hamur, join(app.root, "app/server/badge.svg"), { target: "server" }),
    )
    const response = await assets.serve(new Request(new URL(url, "http://localhost")))
    expect(await response?.text()).toBe("<svg/>")
  } finally {
    await app.cleanup()
  }
})

test("a dev asset checks the link on every request, including a conditional GET", async () => {
  const app = await createApp({
    "app/pages/index.ts": 'export default () => ""',
    "app/label.txt": "first",
    "server/label.txt": "other",
  })
  try {
    const hamur = await createContext({ rootDir: app.root, dev: true })
    const assets = createDevAssets(hamur)
    const link = join(app.root, "app/link.txt")
    await symlink("label.txt", link)
    const url = new URL(await assets.url(checkBrowserFile(hamur, link), link), "http://localhost")
    const first = await assets.serve(new Request(url))
    expect(await first?.text()).toBe("first")
    await unlink(link)
    await symlink("../server/label.txt", link)
    const headers = { "if-none-match": first!.headers.get("etag")! }
    expect((await assets.serve(new Request(url, { headers })))?.status).toBe(404)
    expect((await assets.serve(new Request(url, { method: "HEAD" })))?.status).toBe(404)
  } finally {
    await app.cleanup()
  }
})
