import { afterEach, expect, test } from "bun:test"
import { cp, link, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { assetName, sha256Hex } from "../packages/hamur/src/build/asset-name.ts"
import { build } from "../packages/hamur/src/build/build.ts"
import { createContext } from "../packages/hamur/src/build/context.ts"
import { clientBundle } from "./utils/dev.ts"
import { linkPackages } from "./utils/app.ts"
import { stopProcess } from "./utils/processes.ts"

const DEFINE_CONFIG = JSON.stringify(join(import.meta.dir, "../packages/hamur/src/config/use.ts"))

const CLI = join(import.meta.dir, "../packages/hamur/bin/hamur.ts")
const MARKER = "dev-handler-marker-7f3a"
const roots: string[] = []
const procs: Bun.Subprocess[] = []

afterEach(async () => {
  for (const proc of procs.splice(0)) {
    await stopProcess(proc)
  }
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

const mock = (answer: string) =>
  `export default (request: Request): Response | undefined => (new URL(request.url).pathname.startsWith("/__mock/skip") ? undefined : new Response("${answer} ${MARKER}"));\n`
const MODULE = `export default defineModule({ meta: { name: "dev-mock" }, setup(options, hamur) { addServer("./endpoints/door.ts"); addDevServerHandler({ route: "/__devtools/", handler: () => new Response("module ${MARKER}") }); addWatchFile("./data/watched.json"); } });\n`

async function app(vercel = false): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "hamur-dev-handlers-"))
  roots.push(root)
  await cp(join(import.meta.dir, "fixtures/dev-server"), root, { recursive: true })
  await Bun.write(join(root, "dev/mock.ts"), mock("config"))
  await Bun.write(join(root, "data/watched.json"), "1")
  await Bun.write(
    join(root, "modules/mock.ts"),
    `import { addServer, addDevServerHandler, addWatchFile, defineModule } from "hamur/kit";\n${MODULE}`,
  )
  await writeFile(
    join(root, "hamur.config.ts"),
    `import mock from "./modules/mock.ts";
import { defineConfig } from ${DEFINE_CONFIG}\nexport default defineConfig(() => ({ framework: "html",${vercel ? `preset:"vercel",scheduledTasks:{"@daily":"tick"},` : ""} server:{health:true,openapi:{ui:"scalar"},metrics:{prometheus:{path:"/_hamur/stats",token:"test-metrics"}},revalidate:{token:"0123456789012345678901234567890123456789"}}, use: [mock()], devServer: { handlers: [{ route: "/__mock/", handler: "./dev/mock.ts" }] } }));\n`,
  )
  await Bun.write(
    join(root, "endpoints/door.ts"),
    `import {defineMiddleware,defineServer} from "hamur/server"
export * from "./handlers.ts"
export default defineServer({middleware:[{route:"/_hamur/vendor/**",handler:defineMiddleware(()=>new Response("ready"))}]})`,
  )
  await Bun.write(
    join(root, "endpoints/handlers.ts"),
    `import { defineHandler } from "hamur/server"
export const covered=defineHandler({route:"/api/covered",method:"GET",raw:true,handler:()=>"app"})
export const hook=defineHandler({route:"/_hamur/webhook",method:"POST",raw:true,handler:()=>"ok"})
export const read = defineHandler({route: "/_hamur/catalog/:item", method: "GET", raw: true, handler: () => "catalog"})
export const upload = defineHandler({route: "/_hamur/cms/media/:file", method: "PUT", raw: true, handler: () => "upload"})
export const panel = defineHandler({route: "/_hamur/devtools/api/catalog", method: "GET", raw: true, handler: () => "panel"})`,
  )
  await Bun.write(
    join(root, "server/tasks/tick.ts"),
    'import {defineTask} from "hamur/server"; export default defineTask({run:()=>{}})',
  )
  await linkPackages(root)
  return root
}

function freePort(): number {
  const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() })
  const { port } = probe
  probe.stop(true)
  return port!
}

async function until<T>(
  read: () => Promise<T>,
  done: (value: T) => boolean,
  what: string,
  output: () => string,
  ms = 20_000,
): Promise<T> {
  const end = Date.now() + ms
  let last: T | undefined
  while (Date.now() < end) {
    try {
      last = await read()
      if (done(last)) return last
    } catch {}
    await Bun.sleep(100)
  }
  throw new Error(`Timed out waiting for ${what}; last value ${JSON.stringify(last)}\n${output}`)
}

test("hamur dev answers a config and a module dev handler before the app, and a watched file restarts it once", async () => {
  const root = await app(true)
  const favicon = new Uint8Array(22)
  favicon.set([0, 0, 1, 0, 1, 0, 16, 16])
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ", "base64")
  await writeFile(join(root, "app/favicon.ico"), favicon)
  for (const name of ["icon.png", "opengraph-image.png"]) await writeFile(join(root, "app", name), png)
  const icon = "/_hamur/" + assetName("icon.png", sha256Hex(png))
  const worker = "/_hamur/worker/" + sha256Hex("app/work.ts") + ".js"
  await Bun.write(join(root, "app/work.ts"), 'postMessage("worker answer")')
  await Bun.write(join(root, "app/sw.ts"), 'console.log("service worker")')
  await Bun.write(join(root, "app/sample.png"), png)
  const home = join(root, "app/pages/index.ts")
  await writeFile(
    home,
    (await readFile(home, "utf8")) +
      `
    import work from "../work.ts?worker&url"
    import image from "../sample.png?url"
    console.log("page files", work, image)
  `,
  )
  for (const path of [worker, "/sw.js", icon, "/api/covered"])
    await Bun.write(join(root, "public", path), "public answer")
  const door = join(root, "server/index.ts")
  await writeFile(door, (await readFile(door, "utf8")) + '\nexport { file } from "./file.ts"\n')
  await writeFile(
    join(root, "server/file.ts"),
    `
    import { defineHandler, readAsset } from "hamur/server"
    export const file = defineHandler({ route: "/file", method: "GET", raw: true, handler: (_, { event }) =>
      readAsset(event.url.searchParams.get("url")!) })
  `,
  )
  const port = freePort()
  const base = `http://127.0.0.1:${port}`
  const proc = Bun.spawn([process.execPath, CLI, "dev", root, "--port", String(port), "--host", "127.0.0.1"], {
    cwd: root,
    env: { ...process.env, CRON_SECRET: "test-cron" },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  })
  procs.push(proc)
  let output = ""

  const decoder = new TextDecoder()
  for (const stream of [proc.stdout, proc.stderr]) {
    void (async () => {
      for await (const chunk of stream) output += decoder.decode(chunk)
    })()
  }
  await until(
    async () => output,
    (text) => text.includes("Local:"),
    "the dev server",
    () => output,
    30_000,
  )

  const network = (path: string, method = "GET") =>
    fetch(`${base}/_hamur/${path}`, { method, headers: { "x-forwarded-for": "192.168.1.30" } })
  expect((await fetch(base + "/_hamur/vendor/status")).status, output).toBe(200)
  expect([
    (await network("webhook", "POST")).status,
    (await network("vendor/status")).status,
    (await network("stats")).status,
    (await network("revalidate", "POST")).status,
    (await network("cron")).status,
    (await network("health")).status,
    (await network("openapi.json")).status,
    (await network("api-docs")).status,
    (await network("catalog/a")).status,
    (await network("cms/media/a", "PUT")).status,
    (await network("catalog/a", "POST")).status,
    (await network("devtools/api/catalog")).status,
    (await network("content/dev/chunks/posts.json")).status,
    (await network("cms/extensions/dev.js")).status,
    (await network("qwik/abc.js")).status,
  ]).toEqual([200, 200, 401, 401, 401, 200, 200, 200, 200, 200, 403, 403, 403, 403, 403])
  expect(await (await fetch(`${base}/__mock/a`)).text()).toBe(`config ${MARKER}`)
  expect(await (await fetch(`${base}/__devtools/`)).text()).toBe(`module ${MARKER}`)
  expect((await fetch(`${base}/__mock/skip`)).status).toBe(404)
  expect((await fetch(`${base}/__mockery`)).status).toBe(404)
  const { source } = await clientBundle(base, "page files")
  const asset = source.match(/\/_hamur\/sample-[0-9a-f]{8}\.png/)?.[0]
  if (!asset) throw new Error("Missing sample.png URL in the client bundle")
  await Bun.write(join(root, "public", asset), "public answer")
  const device = (path: string) => fetch(base + path, { headers: { via: "proxy" } })
  const text = async (path: string) => (await device(path)).text()
  expect(await text(worker)).toContain("worker answer")
  expect(await text("/sw.js")).toContain("unregister")
  expect(await (await device(asset)).bytes()).toEqual(new Uint8Array(png))
  expect(await (await device(icon)).bytes()).toEqual(new Uint8Array(png))
  expect(await text("/api/covered")).toBe("public answer")
  expect(await (await fetch(`${base}/api/hello`)).json()).toEqual({ hello: "route-1" })
  const read = (url: string) => fetch(base + "/file?url=" + encodeURIComponent(url))
  expect(await (await read("/__mock/a")).text()).toBe(`config ${MARKER}`)
  expect(await (await read("/__devtools/")).text()).toBe(`module ${MARKER}`)
  expect(await (await read("/favicon.ico")).bytes()).toEqual(favicon)
  for (const name of ["icon.png", "opengraph-image.png"]) {
    const file = await read("/_hamur/" + assetName(name, sha256Hex(png)))
    expect(await file.bytes()).toEqual(new Uint8Array(png))
  }
  const foreign = await fetch(`${base}/__mock/a`, { headers: { host: "evil.example" } })
  expect(foreign.status).toBe(403)
  expect(await foreign.text()).not.toContain(MARKER)

  const crossSite = await fetch(`${base}/__mock/a`, {
    method: "POST",
    body: "x",
    headers: { origin: "https://evil.example" },
  })
  expect([crossSite.status, await crossSite.text()]).toEqual([403, "Cross-site request to /__mock/a refused"])
  expect((await fetch(`${base}/__mock/a`, { method: "POST", body: "x", headers: { origin: base } })).status).toBe(200)

  await writeFile(join(root, "data/watched.json"), "2")
  await until(
    async () => output,
    (text) => text.includes("data/watched.json changed; restarting"),
    "the restart",
    () => output,
  )
  await until(
    async () => output.split("Local:").length - 1,
    (count) => count === 2,
    "the second start",
    () => output,
  )
  expect(output.split("data/watched.json changed; restarting").length - 1).toBe(1)
  expect(await (await fetch(`${base}/__mock/a`)).text()).toBe(`config ${MARKER}`)

  await writeFile(join(root, "dev/mock.ts"), mock("edited"))
  await until(
    () => fetch(`${base}/__mock/a`).then((answer) => answer.text()),
    (text) => text.startsWith("edited"),
    "the edited handler",
    () => output,
  )
}, 90_000)

test("hamur build leaves no trace of a dev handler in .output", async () => {
  const root = await app()
  const hamur = await createContext({ rootDir: root, dev: false })
  await build(hamur)
  await hamur.hooks.callHook("close")
  const files = await readdir(join(root, ".output"), { recursive: true, withFileTypes: true })
  let scanned = 0
  for (const file of files) {
    if (!file.isFile()) continue
    const path = join(file.parentPath, file.name)
    const text = await readFile(path, "utf8")
    scanned++
    expect(text.includes(MARKER), `marker in ${path}`).toBe(false)
    expect(text.includes("__mock"), `__mock in ${path}`).toBe(false)
    expect(text.includes("__devtools"), `__devtools in ${path}`).toBe(false)
  }
  expect(scanned).toBeGreaterThan(0)
}, 120_000)

test(
  "a watched file outside the app restarts hamur dev; a sibling in its folder does not",
  () => outsideSave(false),
  90_000,
)

test("a watched file outside the app restarts dev even without an event for its name", () => outsideSave(true), 90_000)

async function outsideSave(alias: boolean) {
  const root = await app()
  const outside = await mkdtemp(join(tmpdir(), "hamur-dev-handlers-outside-"))
  roots.push(outside)
  const watched = join(outside, "watched.txt")
  const save = alias ? join(outside, "alias.txt") : watched
  await writeFile(watched, "1")
  // A directory watch sees a write through a hard link under the link's name only.
  if (alias) await link(watched, save)
  await writeFile(join(outside, "sibling.txt"), "1")
  await Bun.write(
    join(root, "modules/mock.ts"),
    `import { addWatchFile, defineModule } from "hamur/kit";\nexport default defineModule({ meta: { name: "outside" }, setup() { addWatchFile(${JSON.stringify(watched)}); } });\n`,
  )
  const port = freePort()
  const proc = Bun.spawn([process.execPath, CLI, "dev", root, "--port", String(port), "--host", "127.0.0.1"], {
    cwd: root,
    env: process.env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  })
  procs.push(proc)
  let output = ""
  const decoder = new TextDecoder()
  for (const stream of [proc.stdout, proc.stderr]) {
    void (async () => {
      for await (const chunk of stream) output += decoder.decode(chunk)
    })()
  }
  await until(
    async () => output,
    (text) => text.includes("Local:"),
    "the dev server",
    () => output,
    30_000,
  )
  const restarts = () => output.split("\n").filter((line) => line.includes("changed; restarting"))
  await writeFile(join(outside, "sibling.txt"), "2")
  await writeFile(save, "2")
  await until(
    async () => restarts(),
    (lines) => lines.length > 0,
    "the restart",
    () => output,
  )
  expect(restarts()).toHaveLength(1)
  expect(restarts()[0]).toContain("watched.txt")
  expect(restarts().filter((line) => line.includes("sibling.txt"))).toEqual([])
}
