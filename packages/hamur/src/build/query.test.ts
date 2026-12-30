import { afterEach, expect, test } from "bun:test"
import { realpathSync } from "node:fs"
import { readdir, rm, symlink } from "node:fs/promises"
import { join } from "node:path"
import { createApp, type FakeApp } from "../../../../tests/utils/app.ts"
import { build as buildOutput } from "./build.ts"
import { buildAssetPlugin, buildAssetUrl } from "./assets.ts"
import { checkBrowserFile } from "./import-guard.ts"
import { buildClient } from "./client.ts"
import { addQueryImporter, limitSubBuilds, queryPlugin, queryDependents, queryInputs, stableBundle } from "./query.ts"
import { createContext } from "./context.ts"

const DEFINE_CONFIG = JSON.stringify(join(import.meta.dir, "../config/use.ts"))

const apps: FakeApp[] = []
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.cleanup()))
})

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x31, 0x32, 0x33, 0x34])
const RAW = `<!-- raw-marker --><svg></svg>`
const CSS = `.a { color: red; .b { color: blue } }`
const LIST =
  "?raw, ?url, ?inline, ?script, ?worker, ?sharedworker; ?meta, ?placeholder, ?component for images; ?init, ?module for .wasm"

async function queryApp(
  page: string,
  config = `import { defineConfig } from ${DEFINE_CONFIG}\nexport default defineConfig(() => ({ framework: "fake" }));`,
) {
  const app = await createApp(
    { "app/pages/index.ts": page, "app/a.svg": RAW, "app/w.ts": `export {};`, "app/x.css": CSS },
    config,
  )
  apps.push(app)
  await Bun.write(join(app.root, "app/a.png"), PNG)
  await Bun.write(join(app.root, "app/small.png"), PNG)
  return { app, hamur: await createContext({ rootDir: app.root }) }
}

async function texts(dir: string, extension: RegExp): Promise<string> {
  return (
    await Promise.all(
      (await readdir(dir, { recursive: true }))
        .filter((file) => extension.test(file))
        .map((file) => Bun.file(join(dir, file)).text()),
    )
  ).join("\n")
}

const bundles = async (root: string) => [
  await texts(join(root, ".output/public"), /\.js$/),
  await texts(join(root, ".output/server"), /\.mjs$/),
]

test("a save between reading a query entry and hashing the result rebuilds the text", async () => {
  const app = await createApp({ "entry.ts": "first" })
  apps.push(app)
  const file = join(app.root, "entry.ts")
  let runs = 0
  const build = async () => {
    const text = await Bun.file(file).text()
    if (++runs === 1) await app.write("entry.ts", "newer")
    return { text, inputs: [file] }
  }
  const first = stableBundle(file, build)
  expect((await first).text).toBe("newer")
  expect((await stableBundle(file, build, first)).text).toBe("newer")
  expect(runs).toBe(2)
})

test("a query builds once when its newly discovered dependency predates the build", async () => {
  const app = await createApp({ "entry.ts": 'import "./dep.ts"', "dep.ts": "old" })
  apps.push(app)
  const file = join(app.root, "entry.ts")
  const dep = join(app.root, "dep.ts")
  await Bun.sleep(1100)
  let runs = 0
  const result = await stableBundle(file, async () => {
    runs++
    return { text: await Bun.file(dep).text(), inputs: [file, dep] }
  })
  expect(result.text).toBe("old")
  expect(runs).toBe(1)
})

test("a query rechecks an import discovered during the build", async () => {
  const app = await createApp({ "entry.ts": 'import "./dep.ts"', "dep.ts": "old" })
  apps.push(app)
  const file = join(app.root, "entry.ts")
  const dep = join(app.root, "dep.ts")
  const result = await stableBundle(file, async () => {
    const text = await Bun.file(dep).text()
    if (text === "old") await app.write("dep.ts", "new")
    return { text, inputs: [file, dep] }
  })
  expect(result.text).toBe("new")
})

test("query sub-builds share the processor slots and a failed build releases its slot", async () => {
  const started: number[] = []
  const first = Promise.withResolvers<void>()
  const second = Promise.withResolvers<void>()
  const run = limitSubBuilds(2, async (id: number) => {
    started.push(id)
    if (id === 1) await first.promise
    if (id === 2) await second.promise
    return id
  })
  const results = [1, 2, 3, 4].map(run)
  expect(started).toEqual([1, 2])
  first.reject(new Error("broken stylesheet"))
  await expect(results[0]!).rejects.toThrow("broken stylesheet")
  expect(await results[3]).toBe(4)
  expect(started).toEqual([1, 2, 3, 4])
  second.resolve()
  expect(await results[1]).toBe(2)
})

test("?raw is the file's text in the client and server bundles", async () => {
  const { app, hamur } = await queryApp(`import raw from "../a.svg?raw";\nexport default () => raw;`)
  await buildOutput(hamur)
  for (const bundle of await bundles(app.root)) expect(bundle).toContain(RAW)
})

test("?url of a PNG is the one hashed asset URL in both bundles, and the file is emitted once", async () => {
  const { app, hamur } = await queryApp(
    `import url from "../a.png?url";\nimport plain from "../a.png";\nexport default () => url + "|" + plain;`,
  )
  await buildOutput(hamur)
  for (const bundle of await bundles(app.root))
    expect([...new Set(bundle.match(/\/_hamur\/a-[a-z0-9]+\.png/g))]).toHaveLength(1)
  expect(
    (await readdir(join(app.root, ".output/public/_hamur"))).filter((file) => /^a-[a-z0-9]+\.png$/.test(file)),
  ).toHaveLength(1)
})

test("?url under app.baseURL /docs/ starts with /docs/_hamur/", async () => {
  const { app, hamur } = await queryApp(
    `import url from "../a.png?url";\nexport default () => url;`,
    `import { defineConfig } from ${DEFINE_CONFIG}\nexport default defineConfig(() => ({ framework: "fake", app: { baseURL: "/docs/" } }));`,
  )
  await buildOutput(hamur)
  for (const bundle of await bundles(app.root)) expect(bundle).toMatch(/\/docs\/_hamur\/a-[a-z0-9]+\.png/)
})

test("?inline of a small PNG is a data: URL in both bundles", async () => {
  const { app, hamur } = await queryApp(`import data from "../small.png?inline";\nexport default () => data;`)
  await buildOutput(hamur)
  for (const bundle of await bundles(app.root))
    expect(bundle).toContain(`data:image/png;base64,${Buffer.from(PNG).toString("base64")}`)
})

test("?inline of a .css file is the bundled, minified CSS with nesting lowered, and ?url is a file holding it", async () => {
  const { app, hamur } = await queryApp(
    `import css from "../x.css?inline";\nimport sheet from "../x.css?url";\nexport default () => css + "|" + sheet;`,
  )
  await buildOutput(hamur)
  for (const bundle of await bundles(app.root)) {
    expect(bundle).toContain(".a .b")
    expect(bundle).not.toContain(".a {")
    expect(bundle).toMatch(/\/_hamur\/x-[a-z0-9]+\.css/)
  }
  const files = (await readdir(join(app.root, ".output/public/_hamur"))).filter((file) =>
    /^x-[a-z0-9]+\.css$/.test(file),
  )
  expect(files).toHaveLength(1)
  const written = await Bun.file(join(app.root, ".output/public/_hamur", files[0]!)).text()
  expect(written).toContain(".a .b")
  expect(written).not.toContain(".a {")
  expect(written).not.toContain("&")
})

test("?url of a script is its built ES module as <name>-<hash>.js, packages inlined and exports kept, and ?inline is the same text", async () => {
  const { app, hamur } = await queryApp(
    `import url from "../lib.ts?url";\nimport text from "../lib.ts?inline";\nexport default () => url + "|" + text;`,
  )
  await app.write(
    "app/lib.ts",
    `import { helper } from "helper-pkg";\nexport const createPage = (n: number): number => helper(n) + 1;\n`,
  )
  await app.write(
    "node_modules/helper-pkg/package.json",
    JSON.stringify({ name: "helper-pkg", version: "1.0.0", type: "module", main: "index.js" }),
  )
  await app.write("node_modules/helper-pkg/index.js", `export const helper = (n) => n * 2;\n`)
  await buildOutput(hamur)
  const dir = join(app.root, ".output/public/_hamur")
  const files = (await readdir(dir)).filter((file) => /^lib-[a-z0-9]+\.js$/.test(file))
  expect(files).toHaveLength(1)
  const built = await Bun.file(join(dir, files[0]!)).text()
  expect(built).not.toContain("helper-pkg")
  const module = (await import(join(dir, files[0]!))) as { createPage: (n: number) => number }
  expect(module.createPage(20)).toBe(41)
  for (const bundle of await bundles(app.root)) {
    expect(bundle).toContain(`/_hamur/${files[0]}`)
    expect(bundle.includes(built) || bundle.includes(JSON.stringify(built).slice(1, -1))).toBe(true)
  }
})

test.each([
  [
    `import a from "../a.png?no-inline";`,
    `app/pages/index.ts: "../a.png?no-inline": ?no-inline is not needed: an imported asset is always a URL in Hamur; use ?url or no query`,
  ],
  [
    `import a from "../a.svg?raw&url";`,
    `app/pages/index.ts: "../a.svg?raw&url": one query per import (?worker&url and ?worker&inline are the only pairs)`,
  ],
  [
    `import a from "../a.svg?worker";`,
    `app/pages/index.ts: "../a.svg?worker": ?worker takes .js, .mjs, .cjs, .ts, .mts, .cts, .jsx or .tsx files`,
  ],
  [
    `import a from "../w.ts?worker&raw";`,
    `app/pages/index.ts: "../w.ts?worker&raw": one query per import (?worker&url and ?worker&inline are the only pairs)`,
  ],
  [
    `\nimport a from "../a.svg?raw" with { type: "text" };`,
    `app/pages/index.ts:2:1: HAMUR_E1421 use either ?raw or with { type }, not both`,
  ],
  [`import a from "../a.png?size";`, `app/pages/index.ts: HAMUR_E1423 "../a.png?size": unknown query ?size (${LIST})`],
])("a bad query import fails the build with the importer named: %s", async (statement, message) => {
  const { hamur } = await queryApp(`${statement}\nexport default () => String(a);`)
  await expect(buildClient(hamur)).rejects.toThrow(message)
})

test("a ?raw of a file that does not exist is left to Bun, not reported as an unknown query", async () => {
  const { hamur } = await queryApp(`import a from "../missing.svg?raw";\nexport default () => String(a);`)
  const error = await buildClient(hamur).then(
    () => "",
    (thrown: Error) => thrown.message,
  )
  expect(error).toContain("missing.svg")
  expect(error).not.toContain("unknown query")
})

test("a plugin resolving ?react after hamur-query wins over the guard", async () => {
  const stub = `{ name: "stub-react", setup(build) { build.onResolve({ filter: /\\?react$/ }, () => ({ path: "logo", namespace: "stub-react" })); build.onLoad({ filter: /.*/, namespace: "stub-react" }, () => ({ contents: "export default 'STUB-REACT-MARK';", loader: "js" })); } }`
  const { app, hamur } = await queryApp(
    `import logo from "../a.svg?react";\nexport default () => logo;`,
    `import { defineConfig } from ${DEFINE_CONFIG}\nexport default defineConfig(() => ({ framework: "fake", build: { plugins: [${stub}] } }));`,
  )
  await buildOutput(hamur)
  for (const bundle of await bundles(app.root)) expect(bundle).toContain("STUB-REACT-MARK")
})

test("an edit to a file the CSS imports changes ?inline and ?url on the next build, and names the importer as a dependent", async () => {
  const { app, hamur } = await queryApp(
    `import css from "../x.css?inline";\nimport sheet from "../x.css?url";\nexport default () => css + "|" + sheet;`,
  )
  await app.write("app/x.css", `@import "./base.css";\n.a { color: red }`)
  await app.write("app/base.css", `.base { color: green }`)
  await buildClient(hamur)
  const first = await texts(join(app.root, ".output/public"), /\.js$/)
  expect(first).toContain(".base{color:green}")
  expect(queryDependents(hamur, [join(app.root, "app/base.css")])).toEqual([join(app.root, "app/pages/index.ts")])
  expect(queryDependents(hamur, [join(app.root, "app/other.css")])).toEqual([])

  await app.write("app/base.css", `.base { color: purple }`)
  await rm(join(app.root, ".output"), { recursive: true, force: true })
  await buildClient(hamur)
  const second = await texts(join(app.root, ".output/public"), /\.js$/)
  expect(second).toContain(".base{color:purple}")
  expect(second).not.toContain("green")
  expect(second.match(/\/_hamur\/x-[a-z0-9]+\.css/)?.[0]).not.toBe(first.match(/\/_hamur\/x-[a-z0-9]+\.css/)?.[0])
})

test("a queried file reached by its real path and by the root's symlink is one entry, shown from the root", async () => {
  const { app } = await queryApp(`export default () => "home";`)
  const link = `${app.root}-link`
  await symlink(app.root, link)
  try {
    const hamur = await createContext({ rootDir: link })
    addQueryImporter(hamur, join(link, "app/x.css"), join(link, "app/pages/index.ts"))
    const real = realpathSync(app.root)
    addQueryImporter(hamur, join(real, "app/x.css"), join(real, "app/pages/other.ts"))
    expect(queryInputs(hamur)).toEqual([join(link, "app/x.css")])
    expect(queryDependents(hamur, [join(link, "app/x.css")]).sort()).toEqual([
      join(link, "app/pages/index.ts"),
      join(link, "app/pages/other.ts"),
    ])
  } finally {
    await rm(link, { force: true })
  }
})

test("?inline of a .css file adds no CSS to the chunk's cssBundle, the route's css or the global css, and no stylesheet is written", async () => {
  const { app, hamur } = await queryApp(`import css from "../x.css?inline";\nexport default () => css;`)
  await app.write("app/x.css", `@import "./base.css";\n.a { color: red }`)
  await app.write("app/base.css", `.base { color: green }`)
  const { manifest, output } = await buildClient(hamur)
  expect(manifest.css).toEqual([])
  for (const route of Object.values(manifest.routes)) expect(route.css).toEqual([])
  expect(output.outputs.filter((file) => file.path.endsWith(".css"))).toEqual([])
})

test("browser assets may use app data", async () => {
  const { hamur } = await queryApp('export default () => new URL("../a.svg", import.meta.url).href')
  await buildClient(hamur)
})

for (const [kind, expression, target] of [
  ["literal", 'new URL("../../server/item.json", import.meta.url)', "item.json"],
  ["template", "new URL(`../../server/${name}.json`, import.meta.url)", "item.json"],
  ["worker", 'new Worker(new URL("../../server/job.ts", import.meta.url))', "job.ts"],
  ["shared worker", 'new SharedWorker(new URL("../../server/job.ts", import.meta.url))', "job.ts"],
  ["url", 'import("../badge.ts?url")', "label.server.ts"],
  ["inline", 'import("../badge.ts?inline")', "label.server.ts"],
] as const)
  test("browser assets report server files in a " + kind, async () => {
    const { app, hamur } = await queryApp(`export default (name) => ${expression}`)
    await app.write("server/item.json", '"test-label"')
    await app.write("server/job.ts", 'postMessage("test-label")')
    await app.write("app/badge.ts", 'import label from "./label.server.ts"; document.title = label')
    await app.write("app/label.server.ts", 'export default "test-label"')
    const message = await buildClient(hamur).then(
      () => "",
      (error: Error) => error.message,
    )
    expect(message).toContain(target)
    expect(message).toContain("app/pages/index.ts")
    expect(message).toContain(
      kind === "literal" || kind === "template"
        ? "new URL"
        : kind === "worker"
          ? "Worker"
          : kind === "shared worker"
            ? "SharedWorker"
            : "?" + kind,
    )
    expect(await texts(join(app.root, ".output/public"), /./).catch(() => "")).not.toContain("test-label")
  })

for (const [expression, target] of [
  ['fetch(new URL("./label.json", import.meta.url))', "server/label.json"],
  ['new Worker(new URL("./job.ts", import.meta.url))', "server/job.ts"],
  ['fetch(new URL("../app/label.json", import.meta.url))', ""],
] as const)
  test("client middleware uses browser assets for " + expression, async () => {
    const app = await createApp({
      "app/pages/index.ts": 'import { read } from "#server"; export default () => read()',
      "server/index.ts": 'export { read } from "./read.ts"',
      "server/read.ts":
        'import { defineHandler } from "hamur/server"; import { guard } from "./guard.ts"; export const read = defineHandler({ middleware: [guard], handler: () => 1 })',
      "server/guard.ts": `import { defineMiddleware } from "hamur/app"; export const guard = defineMiddleware({client: ({next}) => { ${expression}; return next() }})`,
      "server/label.json": '"server-label"',
      "app/label.json": '"app-label"',
      "server/job.ts": 'postMessage("server-label")',
    })
    apps.push(app)
    const result = buildClient(await createContext({ rootDir: app.root }))
    if (target) await expect(result).rejects.toThrow(target)
    else await result
  })

for (const query of ["raw", "component"])
  test("browser imports keep server files on the server for ?" + query, async () => {
    const { app, hamur } = await queryApp(
      `import logo from "../../server/logo.svg?${query}"; export default () => logo`,
    )
    await app.write("server/logo.svg", "<svg/>")
    await expect(buildClient(hamur)).rejects.toThrow(/HAMUR_E1371.*server\/logo.svg/)
  })

test("browser assets respect a virtual module denial", async () => {
  const { hamur } = await queryApp(
    'import label from "#hamur/demo"; export default () => label',
    `import {defineConfig} from ${DEFINE_CONFIG}; export default defineConfig(() => ({framework:"fake",build:{importProtection:{client:{deny:["#hamur/demo"]}}}}))`,
  )
  hamur.vfs.set("#hamur/demo", () => 'export default "label"')
  await expect(buildClient(hamur)).rejects.toThrow("importProtection.client.deny")
})

for (const linked of [true, false])
  test("browser assets use a package's server folder, linked " + linked, async () => {
    const { app, hamur } = await queryApp('import url from "paint/server/a.server.ts?url"; export default () => url')
    const dir = linked ? "packages/paint" : "node_modules/paint"
    await app.write(dir + "/package.json", '{"name":"paint","type":"module"}')
    await app.write(dir + "/server/a.server.ts", 'document.title="paint"')
    if (linked) await symlink(join(app.root, dir), join(app.root, "node_modules/paint"))
    await buildClient(hamur)
  })
for (const [folder, name] of [
  ["app/server", "a.css"],
  ["shared/server", "a.png"],
  ["app/server", "a.woff2"],
] as const)
  test("browser assets explain a server folder for " + name, async () => {
    const { app, hamur } = await queryApp(
      `export default () => new URL("../../${folder}/${name}", import.meta.url).href`,
    )
    await app.write(folder + "/" + name, "label")
    await expect(buildClient(hamur)).rejects.toThrow(new RegExp(name + ".*move", "i"))
  })

test("a browser stylesheet import names the server file", async () => {
  const { app, hamur } = await queryApp('import "../server/mail.css";export default () => ""')
  await app.write("app/server/mail.css", ".private{color:red}")
  await expect(buildClient(hamur)).rejects.toThrow(/mail\.css/)
})

for (const name of ["badge.svg", "badge.ts"])
  test("a server component requests a URL for " + name, async () => {
    const { app, hamur } = await queryApp('export default () => ""')
    await app.write("app/server/" + name, name.endsWith(".ts") ? "document.title='label'" : "<svg/>")
    await app.write("app/card.server.ts", `import url from "./server/${name}?url"; export default url`)
    const result = await Bun.build({
      entrypoints: [join(app.root, "app/card.server.ts")],
      plugins: [queryPlugin(hamur, async () => "/badge.svg", "server")],
      throw: false,
    })
    expect(result.success, result.logs.join("\n")).toBe(true)
  })

for (const inline of [false, true])
  test(
    inline
      ? "server mail inlines its stylesheet and assets"
      : "a server component uses its adjacent stylesheet and assets",
    async () => {
      const { app, hamur } = await queryApp('export default () => ""')
      const dir = inline ? "server" : "app/components/server"
      const entry = dir + (inline ? "/mail.ts" : "/Card.server.ts")
      await app.write(
        entry,
        inline ? 'import css from "./mail.css?inline";export default css' : 'import "./mail.css";export default 1',
      )
      await app.write(dir + "/mail.css", '@import "./base.css";.icon{background:url("./logo.svg")}')
      await app.write(dir + "/base.css", ".banner{color:red}")
      await app.write(dir + "/logo.svg", "<svg/>")
      const url = buildAssetUrl(hamur, "server")
      const result = await Bun.build({
        entrypoints: [join(app.root, entry)],
        plugins: [queryPlugin(hamur, url, "server"), buildAssetPlugin(hamur, url, "server")],
        throw: false,
      })
      expect(result.success, result.logs.join("\n")).toBe(true)
      expect((await Promise.all(result.outputs.map((file) => file.text()))).join("")).toContain(".banner")
    },
  )

for (const query of ["url", "inline"]) {
  test("a dependency can load a Node built-in dynamically with ?" + query, async () => {
    const { app, hamur } = await queryApp(`import code from "engine/worker.mjs?${query}"; export default () => code`)
    await app.write("node_modules/engine/package.json", '{"name":"engine","type":"module"}')
    await app.write(
      "node_modules/engine/worker.mjs",
      'if(globalThis.isNode) await import("node:fs");export const value = 1',
    )
    await buildClient(hamur)
  })
  test("a server script can name a sibling with ?" + query, async () => {
    const { app, hamur } = await queryApp('export default () => ""')
    await app.write("server/widget.ts", `import code from "./embed.ts?${query}";export default code`)
    await app.write("server/embed.ts", 'document.title="widget"')
    const result = await Bun.build({
      entrypoints: [join(app.root, "server/widget.ts")],
      plugins: [queryPlugin(hamur, async () => "/embed.js", "server")],
      throw: false,
    })
    expect(result.success, result.logs.join("\n")).toBe(true)
  })
}
for (const form of ["", "?inline", "?url"])
  for (const css of ["url", "@import"])
    test("stylesheet names the browser input for " + css + form, async () => {
      const { app, hamur } = await queryApp(
        form
          ? `import style from "../theme.css${form}";export default () => style`
          : 'import "../theme.css";export default () => ""',
      )
      await app.write("server/x.svg", "<svg></svg>")
      await app.write("server/x.css", ".label{color:red}")
      await app.write(
        "app/theme.css",
        css === "url" ? '.label{background:url("../server/x.svg")}' : '@import "../server/x.css";',
      )
      await expect(buildClient(hamur)).rejects.toThrow(/theme\.css.*server.*x\./)
    })

test("an asset keeps the link name for the URL and copies the linked bytes", async () => {
  const { app, hamur } = await queryApp('export default () => ""')
  const link = join(app.root, "app/link.svg")
  await symlink("a.svg", link)
  const url = await buildAssetUrl(hamur)(checkBrowserFile(hamur, link), link)
  expect(url).toMatch(/\/link-[a-f0-9]+\.svg$/)
  expect(await Bun.file(join(hamur.options.outputDir, "public", url)).text()).toBe(RAW)
})

test("a browser URL checks the file being copied even with a separate source name", async () => {
  const { app, hamur } = await queryApp('export default () => ""')
  await app.write("server/badge.svg", "<svg/>")
  const copy = buildAssetUrl(hamur)
  const file = join(app.root, "server/badge.svg")
  // @ts-expect-error A display name cannot authorize the file being copied.
  await expect(copy(file, join(app.root, "app/a.svg"))).rejects.toThrow("HAMUR_E1371")
})
