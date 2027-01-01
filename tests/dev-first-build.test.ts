import { afterEach, expect, test } from "bun:test"
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { RELOAD_ENDPOINT } from "../packages/hamur/src/dev/virtual.ts"
import { freePort, linkPackages } from "./utils/app.ts"
import { cliEnv } from "./utils/cli-env.ts"
import { clientBundle } from "./utils/dev.ts"
import { stopProcess, track } from "./utils/processes.ts"

const CLI = join(import.meta.dir, "../packages/hamur/bin/hamur.ts")
const DEFINE_CONFIG = JSON.stringify(join(import.meta.dir, "../packages/hamur/src/config/use.ts"))

/** The first server build waits in its transform of the home page for as long as the file `hold` exists. */
const HELD = `import { existsSync } from "node:fs";
import { addTransform, defineModule } from "hamur/kit";

export default defineModule({
  meta: { name: "held" },
  setup() {
    addTransform({
      name: "held",
      target: "server",
      filter: { id: /pages\\/index\\.ts$/ },
      async transform() {
        console.log("server build started");
        while (existsSync("hold")) await Bun.sleep(10);
        return undefined;
      },
    });
  },
});
`

const config = (options = "") =>
  `import held from "./modules/held.ts";\nimport { defineConfig } from ${DEFINE_CONFIG}\nexport default defineConfig(() => ({ framework: "html", use: [held()], ${options} }));\n`
const ROUTE = `import { defineHandler } from "hamur/server";
export const hello = defineHandler({ route: "/api/hello", method: "GET", raw: true, handler: () => new Response("hello") });
`
const page = (text: string) => `export default (): string => "<main>${text}</main>";\n`

interface Dev {
  root: string
  base: string
  proc: Bun.Subprocess<"ignore", "pipe", "pipe">
  output(): string
  printed(text: string): Promise<void>
  /** Lets the first server build go on. */
  release(): Promise<void>
}

const started: Dev[] = []
afterEach(async () => {
  for (const { proc, root } of started.splice(0)) {
    await stopProcess(proc)
    await rm(root, { recursive: true, force: true })
  }
})

async function dev(
  options: { port?: number; flags?: string[]; config?: string; route?: string; held?: boolean } = {},
): Promise<Dev> {
  const root = await mkdtemp(join(await realpath(tmpdir()), "hamur-dev-first-build-"))
  for (const dir of ["modules", "app/pages", "server", "public"]) await mkdir(join(root, dir), { recursive: true })
  await writeFile(join(root, "package.json"), JSON.stringify({ name: "first-build", type: "module" }))
  await writeFile(join(root, "modules/held.ts"), HELD)
  await writeFile(join(root, "hamur.config.ts"), config(options.config))
  await writeFile(join(root, "app/pages/index.ts"), page("first"))
  await writeFile(join(root, "server/index.ts"), 'export { hello } from "./hello.ts"\n')
  await writeFile(join(root, "server/hello.ts"), options.route ?? ROUTE)
  await writeFile(join(root, "public/robots.txt"), "robots")
  if (options.held !== false) await writeFile(join(root, "hold"), "")
  await linkPackages(root)
  const port = options.port ?? freePort()
  const proc = track(
    Bun.spawn([process.execPath, CLI, "dev", root, "--port", String(port), ...(options.flags ?? [])], {
      env: cliEnv(),
      cwd: root,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    }),
  )
  let output = ""
  const drain = async (stream: ReadableStream<Uint8Array>) => {
    const decoder = new TextDecoder()
    for await (const chunk of stream) output += decoder.decode(chunk, { stream: true })
  }
  void drain(proc.stdout)
  void drain(proc.stderr)
  const running: Dev = {
    root,
    base: `http${options.flags?.includes("--https") ? "s" : ""}://localhost:${port}`,
    proc,
    output: () => output,
    async printed(text) {
      for (const end = Date.now() + 40_000; !output.includes(text); await Bun.sleep(20))
        if (Date.now() > end) throw new Error(`Timed out waiting for ${JSON.stringify(text)}\n${output}`)
    },
    release: () => rm(join(root, "hold")),
  }
  started.push(running)
  return running
}

const open = (url: string) =>
  fetch(url, { headers: { accept: "text/html" }, tls: { rejectUnauthorized: false } }).then(async (response) => ({
    status: response.status,
    text: await response.text(),
  }))

const settledWithin = (ms: number, request: Promise<unknown>) =>
  Promise.race([request.then(() => true), Bun.sleep(ms).then(() => false)])

test("the client bundle is ready while the first server build runs, and requests wait for that build", async () => {
  const app = await dev()
  await app.printed("server build started")
  await clientBundle(app.base, "__hamur")
  const requests = ["/", "/missing", "/robots.txt"].map((path) => open(app.base + path))
  expect(await settledWithin(300, Promise.race(requests))).toBe(false)
  expect(app.output()).not.toContain("Local:")

  await app.release()
  const [home, missing, robots] = await Promise.all(requests)
  expect(home!.status).toBe(200)
  expect(home!.text).toContain("<main>first</main>")
  expect(home!.text).toMatch(/src="\/_bun\/client\/[^"]+\.js"[\s\S]*<\/html>/)
  expect(missing!.status).toBe(404)
  expect(robots).toEqual({ status: 200, text: "robots" })
  await app.printed("Local:")
  expect(app.output().indexOf("Server built in")).toBeLessThan(app.output().indexOf("Local:"))
}, 60_000)

test("requests that wait for the first server build get the files saved during it, and an open page reloads", async () => {
  const app = await dev()
  await app.printed("server build started")
  const socket = new WebSocket(`${app.base.replace("http", "ws")}${RELOAD_ENDPOINT}?stamp=0`)
  const reloaded = new Promise<void>((resolve) => {
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(String(data))
      if (message.type === "reload" && message.stamp !== "0") resolve()
    }
  })
  const home = open(app.base + "/")
  const added = open(app.base + "/added")
  expect(await settledWithin(100, Promise.race([home, added]))).toBe(false)
  await writeFile(join(app.root, "app/pages/index.ts"), page("edited"))
  await writeFile(join(app.root, "app/pages/added.ts"), page("added"))
  await app.release()
  expect((await home).text).toContain("<main>edited</main>")
  expect(await added).toMatchObject({ status: 200, text: expect.stringContaining("<main>added</main>") })
  await reloaded
  socket.close()
}, 60_000)

test("a first server build that fails answers the waiting page with the overlay, logs once and recovers", async () => {
  const app = await dev({ route: `import "./nowhere.ts";\n${ROUTE}` })
  await app.printed("server build started")
  const home = open(app.base + "/")
  expect(await settledWithin(100, home)).toBe(false)
  await app.release()
  const failed = await home
  expect(failed.status).toBe(500)
  expect(failed.text.includes("./nowhere.ts") && failed.text.includes("hamur-overlay")).toBe(true)
  await app.printed("Local:")
  expect((await open(app.base + "/")).text === failed.text).toBe(true)
  expect(app.output()).not.toContain("Server built in")
  expect(app.output().split("The server build failed")).toHaveLength(2)

  await writeFile(join(app.root, "server/hello.ts"), ROUTE)
  while ((await open(app.base + "/")).status !== 200) await Bun.sleep(50)
  expect((await open(app.base + "/")).text).toContain("<main>first</main>")
}, 60_000)

test("a config saved during the first server build restarts the server with it", async () => {
  const app = await dev()
  await app.printed("server build started")
  await writeFile(join(app.root, "hamur.config.ts"), config('app: { baseURL: "/shop/" }'))
  await app.release()
  await app.printed("hamur.config.ts changed, restarting")
  while (app.output().split("Local:").length < 3) await Bun.sleep(20)
  expect((await open(app.base + "/shop/")).text).toContain("<main>first</main>")
}, 60_000)

test("--https accepts a request during the first server build", async () => {
  const app = await dev({ flags: ["--https"] })
  await app.printed("server build started")
  const home = open(app.base + "/")
  expect(await settledWithin(300, home)).toBe(false)
  await app.release()
  expect(await home).toMatchObject({ status: 200, text: expect.stringContaining("<main>first</main>") })
}, 60_000)

test("a port in use ends the start before the first server build", async () => {
  using taken = Bun.serve({ port: 0, fetch: () => new Response("taken") })
  const app = await dev({ port: taken.port!, held: false })
  expect(await app.proc.exited).toBe(1)
  await app.printed(`Port ${taken.port} is in use; pick another with --port`)
  expect(app.output()).not.toContain("server build started")
}, 60_000)

test.each(["", "--inspect", "--inspect-brk"])(
  "SIGTERM during the first server build ends it %s",
  async (flag) => {
    const inspector = freePort()
    const app = await dev({ flags: flag ? [`${flag}=${inspector}`] : [], held: flag !== "--inspect-brk" })
    // The process that --inspect-brk holds is started by the build, whose transforms have run by then.
    await app.printed(flag === "--inspect-brk" ? "Debugger: " : "server build started")
    await clientBundle(app.base, "__hamur")
    const home = open(app.base + "/").then(
      () => "answered",
      () => "closed",
    )
    expect(await settledWithin(1_000, home)).toBe(false)
    app.proc.kill("SIGTERM")
    if (flag === "--inspect") await app.release()
    expect(await app.proc.exited).toBe(0)
    expect(await home).toBe("closed")
    expect(app.output()).not.toContain("Local:")
    Bun.serve({ port: Number(new URL(app.base).port), fetch: () => new Response() }).stop(true)
  },
  60_000,
)
