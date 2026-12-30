import { symlink } from "node:fs/promises"
import { afterEach, expect, test } from "bun:test"
import { join } from "node:path"
import { createApp, type FakeApp } from "../../../../tests/utils/app.ts"
import { createDevAssets } from "../dev/assets.ts"
import { buildAssetPlugin } from "./assets.ts"
import { createContext } from "./context.ts"
import { buildClient } from "./client.ts"

const apps: FakeApp[] = []
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.cleanup()))
})

for (const dev of [false, true])
  test("a server component stylesheet emits a large adjacent image, dev " + dev, async () => {
    const bytes = "a".repeat(9000)
    const app = await createApp({
      "app/pages/index.ts": 'export default () => ""',
      "app/components/server/card.css": '.card { background:url("./bg.png") }',
      "app/components/server/bg.png": bytes,
    })
    apps.push(app)
    const hamur = await createContext({ rootDir: app.root, dev })
    const assets = createDevAssets(hamur)
    const result = await Bun.build({
      entrypoints: [join(app.root, "app/components/server/card.css")],
      plugins: [dev ? assets.plugin : buildAssetPlugin(hamur)],
      throw: false,
    })
    expect(result.success, result.logs.join("\n")).toBe(true)
    const css = await result.outputs[0]!.text()
    const url = css.match(/\/_hamur\/bg-[a-f0-9]+\.png/)![0]
    if (dev) expect(await (await assets.serve(new Request("http://localhost" + url)))?.text()).toBe(bytes)
    else expect(await Bun.file(join(hamur.options.outputDir, "public", url)).text()).toBe(bytes)
  })

for (const path of ["../server/x", "../server/x.css?v=1"])
  test("a stylesheet refuses " + path, async () => {
    const app = await createApp({
      "app/pages/index.ts": 'import "../i.css";export default () => ""',
      "app/i.css": `@import "${path}";`,
      "server/x.css": ".private { color:red }",
    })
    apps.push(app)
    await expect(buildClient(await createContext({ rootDir: app.root }))).rejects.toThrow(/HAMUR_E1371.*server\/x/)
  })

test("composes keeps the short name of a missing stylesheet", async () => {
  const app = await createApp({
    "app/pages/index.ts": 'import css from "../a.module.css";export default () => css.a',
    "app/a.module.css": '.a{composes: b from "./missing.module.css"}',
  })
  apps.push(app)
  await expect(buildClient(await createContext({ rootDir: app.root }))).rejects.toThrow(
    "app/missing.module.css: ENOENT: no such file or directory, open ",
  )
})

test("the client checks the stylesheet Bun chose for a package", async () => {
  const app = await createApp({
    "app/pages/index.ts": 'import "../i.css";export default () => ""',
    "app/i.css": '@import "theme";',
    "node_modules/theme/package.json": JSON.stringify({ name: "theme", exports: { ".": { style: "./style.css" } } }),
    "server/x.css": ".private { color:red }",
  })
  apps.push(app)
  await symlink(join(app.root, "server/x.css"), join(app.root, "node_modules/theme/style.css"))
  await expect(buildClient(await createContext({ rootDir: app.root }))).rejects.toThrow(/HAMUR_E1371/)
})
