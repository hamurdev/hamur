import { readdir, realpath, symlink } from "node:fs/promises"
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

for (const dev of [false, true]) {
  async function bundle(files: Record<string, string>, serverDir = "server") {
    const app = await createApp(files)
    apps.push(app)
    const hamur = await createContext({ rootDir: app.root, dev, overrides: { serverDir } })
    return Bun.build({
      entrypoints: [join(app.root, "app/style.css")],
      plugins: [dev ? createDevAssets(hamur).plugin : buildAssetPlugin(hamur)],
      throw: false,
    })
  }

  for (const rule of [
    ".a{background:url(../server/a.png?v=1)}",
    '.a{background:url("../server/a.png#part")}',
    ".a{background:url('../server/a.png?v=1#part')}",
    '@font-face{font-family:a;src:local("a"),url(../server/a.woff2?v=1) format("woff2")}',
    ".a{background:image-set(url(../server/a.png#part) 2x)}",
    '.a{background:image-set("../server/a.png?v#part" 2x)}',
    ".a{background:url(#icons/a.png?v=1)}",
    ".a{background:url(../server/a.bin?v=1)}",
    ".a{background:url(../server/a.bin)}",
    String.raw`.a{background:url("..\\server\\a.bin")}`,
    ".a{background:url(../server/a)}",
    ".a{background:url(./a.server.bin)}",
  ])
    test(`CSS checks the file in ${rule}, dev ${dev}`, async () => {
      const result = await bundle({
        "package.json": JSON.stringify({ imports: { "#icons/*": "./server/*" } }),
        "app/style.css": rule,
        "server/a.png": "image",
        "server/a.woff2": "font",
        "server/a.bin": "other",
        "server/a": "no extension",
        "app/a.server.bin": "named",
      })
      expect(result.logs.join("\n")).toMatch(/HAMUR_E1371.*(?:server\/a|a\.server)/)
    })

  test(`CSS checks the configured server folder, dev ${dev}`, async () => {
    const result = await bundle(
      {
        "app/style.css": ".a{background:url(../backend/a.bin)}",
        "backend/a.bin": "other",
      },
      "backend",
    )
    expect(result.logs.join("\n")).toMatch(/HAMUR_E1371.*backend\/a.bin/)
  })

  test(`CSS prefers a literal file name and keeps a fragment on an inline image, dev ${dev}`, async () => {
    const result = await bundle({
      "app/style.css": '.a{background:url("./a.png?v"),url("./a.png#id"),url("./a.png?v=1#icon")}',
      "app/a.png": "base",
      "app/a.png?v": "query",
      "app/a.png#id": "hash",
    })
    expect(result.success, result.logs.join("\n")).toBe(true)
    const css = await result.outputs[0]!.text()
    for (const text of ["query", "hash", "base"]) expect(css).toContain(btoa(text))
    expect(css).toContain("#icon")
  })
}

test("a component style imports a layer stylesheet with a font URL", async () => {
  const app = await createApp(
    {
      "app/pages/index.vue": '<template><p>Hello</p></template><style>@import "#layer/font.css";</style>',
      "package.json": JSON.stringify({ imports: { "#layer/*": "./layers/base/app/*" } }),
      "layers/base/hamur.config.ts": 'import {defineConfig} from "hamur"; export default defineConfig(() => ({}))',
      "layers/base/app/font.css": "@font-face{font-family:a;src:url(../server/a.woff2?v#id)}",
      "layers/base/server/a.woff2": "font",
    },
    'import {defineConfig} from "hamur";import base from "./layers/base/hamur.config.ts";export default defineConfig(()=>({framework:"vue",use:[base()]}))',
  )
  apps.push(app)
  await linkPackages(app.root)
  await expect(buildClient(await createContext({ rootDir: app.root }))).rejects.toThrow(
    /HAMUR_E1371.*layers\/base\/server/,
  )
})

test("a public CSS URL keeps its query and fragment below the base URL", async () => {
  const app = await createApp({
    "app/pages/index.ts": 'import "../i.css";export default () => ""',
    "app/i.css": ".hero{background:url(/hero.png?v=1#part)}",
    "public/hero.png": "hero",
  })
  apps.push(app)
  const hamur = await createContext({ rootDir: app.root, overrides: { app: { baseURL: "/docs/" } } })
  const result = await Bun.build({
    entrypoints: [join(app.root, "app/i.css")],
    plugins: [buildAssetPlugin(hamur)],
  })
  expect(await result.outputs[0]!.text()).toContain("/docs/hero.png?v=1#part")
})

for (const name of ["./a.png?v=1", "theme/a.png?v=1"])
  test("CSS checks the literal file named " + name, async () => {
    const app = await createApp({
      "app/pages/index.ts": 'import "../i.css";export default () => ""',
      "app/i.css": `.a{background:url(${name})}`,
      "app/a.png": "short",
      "node_modules/theme/package.json": '{"name":"theme"}',
      "server/a.png": "other",
    })
    apps.push(app)
    const dir = name.startsWith(".") ? "app" : "node_modules"
    await symlink(join(app.root, "server/a.png"), join(app.root, dir, name))
    await expect(buildClient(await createContext({ rootDir: app.root }))).rejects.toThrow(/HAMUR_E1371/)
  })

for (const suffix of ["?v", "#id"])
  test("@import prefers a literal file named a" + suffix + ".css", async () => {
    const app = await createApp({
      "app/pages/index.ts": 'import "../i.css";export default () => ""',
      "app/i.css": `@import "./a${suffix}.css";`,
      ["app/a" + suffix + ".css"]: ".literal { color: red }",
      "server/a.css": ".other { color: blue }",
    })
    apps.push(app)
    await symlink("../server/a.css", join(app.root, "app/a"))
    await expectStyle(app, ".literal")
  })

for (const pause of [false, true])
  test("a plugin resolves a CSS image once, await " + pause, async () => {
    const app = await createApp({
      "app/i.css": '.a{background:url("./ok.png")}',
      "app/ok.png": "ok",
    })
    apps.push(app)
    const hamur = await createContext({ rootDir: app.root })
    let calls = 0
    const result = await Bun.build({
      entrypoints: [join(app.root, "app/i.css")],
      plugins: [
        buildAssetPlugin(hamur),
        {
          name: "image",
          setup(build) {
            build.onResolve({ filter: /\.png/ }, async (args) => {
              if (args.pluginData === "mine") return
              if (++calls > 4) throw new Error("repeated image resolution")
              if (pause) await Promise.resolve()
              return build.resolve(args.path, { ...args, pluginData: "mine" })
            })
          },
        },
      ],
      throw: false,
    })
    expect(calls).toBe(1)
    expect(result.success, result.logs.join("\n")).toBe(true)
    expect(await result.outputs[0]!.text()).toContain(btoa("ok"))
  })

for (const name of ["l.bin", "link"])
  for (const dev of [false, true])
    test("CSS checks a link named " + name + ", dev " + dev, async () => {
      const app = await createApp({
        "app/pages/index.ts": 'import "../i.css";export default () => ""',
        "app/i.css": `.a{background:url("./${name}")}`,
        "server/a.bin": "image",
      })
      apps.push(app)
      await symlink("../server/a.bin", join(app.root, "app", name))
      const hamur = await createContext({ rootDir: app.root, dev })
      if (dev) {
        const result = await Bun.build({
          entrypoints: [join(app.root, "app/i.css")],
          plugins: [createDevAssets(hamur).plugin],
          throw: false,
        })
        expect(result.logs.join("\n")).toMatch(/HAMUR_E1371.*server\/a.bin/)
      } else await expect(buildClient(hamur)).rejects.toThrow(/HAMUR_E1371.*server\/a.bin/)
    })

for (const marker of ["?", "#"])
  for (const dev of [false, true])
    test("an emitted CSS URL encodes " + marker + " in a file name, dev " + dev, async () => {
      const bytes = "a".repeat(9000)
      const app = await createApp({
        "app/i.css": `.a{background:url("./big${marker}n.png")}`,
        [`app/big${marker}n.png`]: bytes,
      })
      apps.push(app)
      const hamur = await createContext({ rootDir: app.root, dev })
      const assets = createDevAssets(hamur)
      const result = await Bun.build({
        entrypoints: [join(app.root, "app/i.css")],
        plugins: [dev ? assets.plugin : buildAssetPlugin(hamur)],
      })
      const css = await result.outputs[0]!.text()
      const url = new URL(css.match(/url\(["']?([^)"']+)/)![1]!, "http://localhost")
      expect(url.pathname).toContain("big" + encodeURIComponent(marker) + "n-")
      if (dev) expect(await (await assets.serve(new Request(url)))?.text()).toBe(bytes)
      else
        expect(await Bun.file(join(hamur.options.outputDir, "public", decodeURIComponent(url.pathname))).text()).toBe(
          bytes,
        )
    })

for (const path of ["./ok.png", "./ok.png?v"])
  test("the client checks the final file a plugin before the asset plugin returns for " + path, async () => {
    const app = await createApp({
      "app/pages/index.ts": 'import "../i.css";export default () => ""',
      "app/i.css": `.a{background:url("${path}")}`,
      "app/ok.png": "ok",
      "server/a.png": "image",
    })
    apps.push(app)
    const hamur = await createContext({ rootDir: app.root })
    let calls = 0
    hamur.hooks.hook("build:client:config", (config) => {
      config.plugins!.unshift({
        name: "redirect",
        setup(build) {
          build.onResolve({ filter: /ok\.png/ }, async (args) => {
            if (args.pluginData === "mine") return
            if (++calls > 4) throw new Error("repeated image resolution")
            const result = await build.resolve(args.path, { ...args, pluginData: "mine" })
            return { ...result, path: join(app.root, "server/a.png") }
          })
        },
      })
    })
    await expect(buildClient(hamur)).rejects.toThrow(/HAMUR_E1371.*server\/a.png/)
    expect(calls).toBe(1)
  })

test("data from a stylesheet loader does not skip the dev check", async () => {
  const app = await createApp({ "app/i.css": "", "server/a.png": "image" })
  apps.push(app)
  const hamur = await createContext({ rootDir: app.root, dev: true })
  const result = await Bun.build({
    entrypoints: [join(app.root, "app/i.css")],
    plugins: [
      createDevAssets(hamur).plugin,
      {
        name: "styles",
        setup(build) {
          build.onLoad({ filter: /i\.css$/ }, () => ({
            contents: ".a{background:url(../server/a.png?v)}",
            loader: "css",
            pluginData: "styles",
          }))
        },
      },
    ],
    throw: false,
  })
  expect(result.logs.join("\n")).toContain("HAMUR_E1371")
})

for (const mode of ["build", "metafile", "dev"])
  for (const server of [false, true])
    test(`overlapping CSS requests each resolve the image, server ${server}, ${mode}`, async () => {
      const dev = mode === "dev"
      const file = server ? "../server/a.png" : "./a.png"
      const url = `url("${file}")`
      const app = await createApp({
        "app/style.css": `.a{background:${url}}.b{mask-image:${url}}@media print{.c{background:${url}}}`,
        [server ? "server/a.png" : "app/a.png"]: "a".repeat(9000),
      })
      apps.push(app)
      const hamur = await createContext({ rootDir: app.root, dev })
      const result = await Bun.build({
        entrypoints: [join(app.root, "app/style.css")],
        metafile: mode === "metafile",
        plugins: [
          dev ? createDevAssets(hamur).plugin : buildAssetPlugin(hamur),
          {
            name: "slow",
            setup(build) {
              build.onResolve({ filter: /\.png$/ }, async () => {
                await Bun.sleep(20)
              })
            },
          },
        ],
        throw: false,
      })
      if (server) expect(result.logs.filter((log) => log.message.includes("HAMUR_E1371"))).toHaveLength(3)
      else {
        expect(result.success, result.logs.join("\n")).toBe(true)
        const css = await result.outputs[0]!.text()
        expect(css.match(/\/_hamur\/a-[0-9a-f]+\.png/g)).toHaveLength(3)
      }
    })

test("nested resolution keeps the loader, module count and import attributes of CSS assets", async () => {
  const app = await createApp({
    "app/style.css": '.a{background:url("./a.png")} .b{background:url("./a.png")}',
    "app/a.png": "small",
    "app/text.png": "hello",
    "app/entry.ts": 'import text from "./text.png" with { type: "text" }; export default text',
  })
  apps.push(app)
  const hamur = await createContext({ rootDir: app.root })
  const root = await realpath(app.root)
  async function bundle(plugins: Bun.BunPlugin[]) {
    const loads: unknown[] = []
    const result = await Bun.build({
      entrypoints: ["style.css", "entry.ts"].map((name) => join(root, "app", name)),
      metafile: true,
      plugins: [
        ...plugins,
        {
          name: "observe",
          setup(build) {
            build.onLoad({ filter: /\/a\.png$/ }, (args) => {
              loads.push(args.with)
            })
          },
        },
      ],
    })
    return {
      loads,
      inputs: result.metafile!.inputs,
      output: await Promise.all(result.outputs.map((file) => file.text())),
    }
  }
  const plain = await bundle([])
  expect(plain.loads).toHaveLength(1)
  expect(await bundle([buildAssetPlugin(hamur)])).toEqual(plain)
})
