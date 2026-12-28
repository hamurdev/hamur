import { afterAll, beforeAll, expect } from "bun:test"
import { join } from "node:path"
import { BUILT_IN_PROVIDERS } from "../../packages/image/src/options.ts"
import { browserDescribe, browserTest, previewFixture, SERVER_TIMEOUT } from "./runner.ts"

const options = {
  origin: "https://images.example",
  source: "https://assets.example",
  sourceURL: "https://assets.example",
  cloudName: "demo",
  accountHash: "demo",
  projectName: "demo",
  projectId: "demo",
}
const providers = Object.fromEntries(BUILT_IN_PROVIDERS.map((name) => [name, { options }]))
const inputs = [
  "/my photo@2x.jpg",
  "/my%20photo%402x.jpg",
  "https://CDN.example:443/a/x.jpg?v=2#x",
  "/cdn/x.jpg#x",
  "/logo.svg#x",
]
const table = `import { getImage, getSizes } from "@hamur/image/html"
export function rows() {
  return ${JSON.stringify(BUILT_IN_PROVIDERS)}.map(provider =>
    ${JSON.stringify(inputs)}.map(src => [
      provider, src, getImage(src, { width: 320 }, { provider }).url, getSizes(src, { provider, width: 320 })
    ])
  )
}`

browserDescribe("image provider URLs", () => {
  let app: Awaited<ReturnType<typeof previewFixture>>

  beforeAll(async () => {
    app = await previewFixture("image-endpoint", "image-urls", async (root) => {
      const config = {
        providers,
        widths: [320, 640],
        domains: ["cdn.example"],
        alias: { "/cdn": "https://cdn.example/a" },
      }
      await Bun.write(
        join(root, "hamur.config.ts"),
        `import image from "@hamur/image"
import { defineConfig } from "hamur"
export default defineConfig(() => ({ framework: "html", app: { scripts: true }, use: [image(${JSON.stringify(config)})] }))`,
      )
      await Bun.write(join(root, "app/rows.ts"), table)
      await Bun.write(
        join(root, "app/pages/index.ts"),
        `import { rows } from "../rows.ts"
export default () => "<main>" + encodeURIComponent(JSON.stringify(rows())) + "</main>"`,
      )
      await Bun.write(
        join(root, "app/plugins/urls.client.ts"),
        `import { definePlugin } from "hamur/app"
import { rows } from "../rows.ts"
export default definePlugin(() => { window.imageRows = rows() })`,
      )
    })
  }, SERVER_TIMEOUT)

  afterAll(() => app?.stop())

  const target = { label: "image-urls", origin: () => app.origin, output: () => app.output() }
  browserTest(
    "every provider gives the same URLs and candidates on the server and in the browser",
    target,
    async (page) => {
      await page.goto("/")
      await page.settle()
      const server = await page.evaluate<unknown[][]>(
        'JSON.parse(decodeURIComponent(document.querySelector("main").textContent))',
      )
      const browser = await page.evaluate<unknown[][]>("window.imageRows")
      expect(server).toHaveLength(BUILT_IN_PROVIDERS.length)
      for (const [i, name] of BUILT_IN_PROVIDERS.entries()) {
        expect(server[i]).toHaveLength(inputs.length)
        expect([name, browser[i]]).toEqual([name, server[i]])
      }
    },
  )
})
