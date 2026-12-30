import { readdir, symlink } from "node:fs/promises"
import { afterEach, expect, test } from "bun:test"
import { join } from "node:path"
import { createApp, linkPackages, type FakeApp } from "../../../../tests/utils/app.ts"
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

async function expectStyle(app: FakeApp, selector: string, plugins: Bun.BunPlugin[] = []) {
  const hamur = await createContext({ rootDir: app.root, overrides: { build: { plugins } } })
  await buildClient(hamur)
  const dir = join(hamur.options.outputDir, "public", "_hamur")
  const styles = (await readdir(dir)).filter((file) => file.endsWith(".css"))
  expect((await Promise.all(styles.map((file) => Bun.file(join(dir, file)).text()))).join("\n")).toContain(selector)
}

for (const url of ["https://cdn.test/a.woff2", "//cdn.test/a.woff2"])
  test("a stylesheet keeps the remote URL " + url, async () => {
    const app = await createApp({
      "app/pages/index.ts": 'import "../i.css";export default () => ""',
      "app/i.css": `@font-face { font-family: demo; src: url("${url}") }`,
    })
    apps.push(app)
    await expectStyle(app, url)
  })

for (const namespace of ["t", "my_ns"])
  test("a stylesheet imports a plugin style in namespace " + namespace, async () => {
    const app = await createApp({
      "app/pages/index.ts": 'import "../i.css";export default () => ""',
      "app/i.css": '@import "theme";',
    })
    apps.push(app)
    await expectStyle(app, ".dark", [
      {
        name: "theme",
        setup(build) {
          build.onResolve({ filter: /^theme$/ }, () => ({ path: "dark", namespace }))
          build.onLoad({ filter: /.*/, namespace }, () => ({ contents: ".dark { color: black }", loader: "css" }))
        },
      },
    ])
  })

test("Bun reports a missing local stylesheet at the import", async () => {
  const app = await createApp({
    "app/pages/index.ts": 'import "../i.css";export default () => ""',
    "app/i.css": '@import "./missing.css";',
  })
  apps.push(app)
  await expect(buildClient(await createContext({ rootDir: app.root }))).rejects.toThrow(
    'app/i.css:1:1: Could not resolve: "./missing.css"',
  )
})

test("a stylesheet imports a module template", async () => {
  const app = await createApp(
    {
      "app/pages/index.ts": 'import "../i.css";export default () => ""',
      "app/i.css": '@import "#hamur/extra.css";',
    },
    `import { defineConfig } from "hamur";
import { defineModule, addTemplate } from "hamur/kit";
const extra = defineModule({meta:{name:"extra"},setup(){addTemplate({filename:"extra.css",getContents:()=>".extra {color:red}"})}});
export default defineConfig(() => ({framework:"fake",use:[extra()]}))`,
  )
  apps.push(app)
  await expectStyle(app, ".extra")
})

test("a Vue style block below a server folder imports its adjacent stylesheet", async () => {
  const app = await createApp(
    {
      "app/pages/index.vue":
        '<script setup>import Card from "../components/server/Card.server.vue"</script><template><Card/></template>',
      "app/components/server/Card.server.vue":
        '<template><p class="card">Card</p></template><style>@import "./a.css";</style>',
      "app/components/server/a.css": ".card {color:red}",
    },
    'import { defineConfig } from "hamur"; export default defineConfig(() => ({framework:"vue"}))',
  )
  apps.push(app)
  await linkPackages(app.root)
  await expectStyle(app, ".card")
})

for (const name of ["theme", "./theme"])
  test("a linked folder beside a stylesheet does not replace " + name, async () => {
    const app = await createApp({
      "app/pages/index.ts": 'import "../i.css";export default () => ""',
      "app/i.css": `@import "${name}";`,
      "shared/t/readme.txt": "",
      ...(name === "theme"
        ? {
            "node_modules/theme/package.json": JSON.stringify({
              name: "theme",
              exports: { ".": { style: "./style.css" } },
            }),
            "node_modules/theme/style.css": ".theme {color:red}",
          }
        : { "app/theme.css": ".theme {color:red}" }),
    })
    apps.push(app)
    await symlink("../shared/t", join(app.root, "app/theme"))
    await expectStyle(app, ".theme")
  })
