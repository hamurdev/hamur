import { expect, test } from "bun:test"
import { rename, symlink } from "node:fs/promises"
import { join } from "node:path"
import { createApp } from "../../../../tests/utils/app.ts"
import { build } from "../build/build.ts"
import { createContext } from "../build/context.ts"
import { loadServer } from "../build/prerender-server.ts"
import { PRESETS } from "./index.ts"

const standalone = [
  "aws-lambda",
  "azure-functions",
  "azure-swa",
  "edgeone-pages",
  "node-middleware",
  "stormkit",
  "zeabur",
]
for (const preset of PRESETS) {
  if (preset.name === "bun-compile" || !(preset.serveStatic || preset.prerender || standalone.includes(preset.name)))
    continue
  test(`readAsset reads a public file under the base URL on ${preset.name}`, async () => {
    const app = await createApp({
      "app/pages/index.ts": 'export default () => "home"',
      "public/hello world.txt": "public bytes",
      "/copy.txt":
        'import { readAsset } from "hamur/server"; export default () => readAsset("/base/hello%20world.txt?v=1")',
    })
    try {
      const hamur = await createContext({
        rootDir: app.root,
        overrides: {
          preset: preset.name,
          app: { baseURL: "/base/" },
          prerender: { routes: preset.prerender ? ["/copy.txt"] : [] },
        },
      })
      await build(hamur, { buildRefused: true })
      const output = join(app.root, ".output")
      if (preset.prerender) {
        expect(
          await Bun.file(join(output, "public", preset.name.startsWith("cloudflare") ? "base" : "", "copy.txt")).text(),
        ).toBe("public bytes")
        return
      }
      if (!preset.serveStatic) await rename(join(output, "public"), join(output, "cdn"))
      const fetch = await loadServer({ entry: join(output, "server/index.mjs"), base: "/base", sharedData: false })
      expect(await (await fetch(new Request("http://127.0.0.1:1/base/copy.txt"))).text()).toBe("public bytes")
    } finally {
      await app.cleanup()
    }
  }, 30_000)
}

test("aws-lambda leaves public bytes out of a server without readAsset", async () => {
  const app = await createApp({ "app/pages/index.ts": 'export default () => "home"', "public/payload.txt": "unused" })
  try {
    await build(await createContext({ rootDir: app.root, overrides: { preset: "aws-lambda" } }))
    const server = join(app.root, ".output/server")
    expect(await Bun.file(join(server, "public.files/payload.txt")).exists()).toBe(false)
  } finally {
    await app.cleanup()
  }
})

test.each(["node", "aws-lambda"])("%s reads file and directory links in public", async (preset) => {
  const app = await createApp({
    "app/pages/index.ts": 'export default () => "home"',
    "public/local.txt": "local",
    "assets-src/real.txt": "outside",
    "/read":
      'import { readAsset } from "hamur/server"; export default () => Promise.all(["alias.txt", "link.txt", "folder/real.txt"].map(async path => (await readAsset("/" + path)).text())).then(values => Response.json(values))',
  })
  try {
    for (const [file, target] of [
      ["alias.txt", "local.txt"],
      ["link.txt", "../assets-src/real.txt"],
      ["folder", "../assets-src"],
    ] as const)
      await symlink(target, join(app.root, "public", file))
    await build(await createContext({ rootDir: app.root, overrides: { preset } }))
    const entry = join(app.root, ".output/server/index.mjs")
    const fetch = await loadServer({ entry, base: "/", sharedData: false })
    const response = await fetch(new Request("http://127.0.0.1:1/read"))
    expect(await response.json()).toEqual(["local", "outside", "outside"])
  } finally {
    await app.cleanup()
  }
})

test("aws-lambda reads public files during prerender and leaves protected bytes out of the copy", async () => {
  const app = await createApp({
    "app/pages/index.ts": 'export default () => "home"',
    "public/open.txt": "open",
    "public/secret.txt": "guarded",
    "/read.txt": 'import { readAsset } from "hamur/server"; export default () => readAsset("/open.txt")',
  })
  try {
    await build(
      await createContext({
        rootDir: app.root,
        overrides: {
          preset: "aws-lambda",
          routeRules: { "/secret.txt": { basicAuth: { username: "test", password: "example" } } },
          prerender: { routes: ["/read.txt"] },
        },
      }),
    )
    const output = join(app.root, ".output")
    expect(await Bun.file(join(output, "public/read.txt")).text()).toBe("open")
    expect(await Bun.file(join(output, "server/public.files/open.txt")).text()).toBe("open")
    expect(await Bun.file(join(output, "server/public.files/secret.txt")).exists()).toBe(false)
  } finally {
    await app.cleanup()
  }
})
