import { afterEach, expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { copyFixture, linkPackages, writeDoorFiles } from "./utils/app.ts"
import { stopProcess, track } from "./utils/processes.ts"

const DEFINE_CONFIG = JSON.stringify(join(import.meta.dir, "../packages/hamur/src/config/use.ts"))

const STALE = "The Hamur config changed; restart the host"
const MISSING_CONFIG =
  "createDevMiddleware needs Bun to start with the generated config: run bun --config=.hamur/dev/bunfig.toml <file>"

const HOST = `import { createDevMiddleware } from "hamur/kit";

const dev = await createDevMiddleware();
const results: string[] = [];
const server = Bun.serve({
  port: 0,
  hostname: "localhost",
  development: { hmr: true },
  routes: {
    ...dev.routes,
    "/health": new Response("ok"),
    "/host/results": () => Response.json(results),
    "/host/exit-listeners": () => new Response(String(process.listenerCount("exit"))),
    "/host/close": async () => {
      await dev.close();
      return new Response("closed");
    },
  },
  async fetch(request, server) {
    const { pathname } = new URL(request.url);
    if (pathname === "/host/socket") return server.upgrade(request, { data: { own: true } }) ? undefined : new Response("upgrade failed", { status: 400 });
    const answer = await dev.fetch(request, server);
    results.push(pathname + " " + (answer === null ? "null" : answer === undefined ? "undefined" : "response"));
    if (answer === null) return;
    return answer ?? new Response("host " + pathname + " " + (request.method === "POST" ? await request.text() : ""));
  },
  websocket: {
    open: (ws) => dev.websocket.open?.(ws),
    message(ws, message) {
      dev.websocket.message?.(ws, message);
      if (!ws.data?.hamur) ws.send("own " + message);
    },
    close: (ws, code, reason) => dev.websocket.close?.(ws, code, reason),
  },
});
console.log("host listening " + server.url.origin);
`

const roots: string[] = []
const hosts: Bun.Subprocess[] = []
afterEach(async () => {
  for (const host of hosts.splice(0)) {
    await stopProcess(host)
  }
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function until<T>(
  read: () => Promise<T>,
  done: (value: T) => boolean,
  what: string,
  output: () => string,
  ms = 60_000,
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
  throw new Error("Timed out waiting for " + what + "; last value " + JSON.stringify(last) + "\n" + output())
}

/** Pids other than `except` whose environment carries the marker: every process the host's dev middleware started. */
async function marked(marker: string, except: number): Promise<number[]> {
  const found: number[] = []
  for (const entry of await readdir("/proc")) {
    if (!/^\d+$/.test(entry) || Number(entry) === except || Number(entry) === process.pid) continue
    const environ = await readFile("/proc/" + entry + "/environ", "latin1").catch(() => "")
    if (environ.split("\0").includes("HAMUR_TEST_MARKER=" + marker)) found.push(Number(entry))
  }
  return found
}

const HOME = 'export default function Home(): string {\n  return "<h1>home from hamur</h1>";\n}\n'

async function hostApp(home = HOME): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "hamur-dev-middleware-"))
  roots.push(root)
  await mkdir(join(root, "app/pages"), { recursive: true })
  await writeFile(join(root, "package.json"), JSON.stringify({ name: "dev-middleware", type: "module" }))
  await writeFile(
    join(root, "hamur.config.ts"),
    "import { defineConfig } from " + DEFINE_CONFIG + '\nexport default defineConfig(() => ({ framework: "html" }));\n',
  )
  await writeFile(join(root, "app/pages/index.ts"), home)
  await writeDoorFiles(root, {
    "POST /api/echo": 'export default async (event) => new Response("echo " + (await event.request.text()));\n',
  })
  await writeFile(join(root, "host.ts"), HOST)
  await linkPackages(root)
  return root
}

function start(root: string, args: string[], marker: string) {
  const host = track(
    Bun.spawn([process.execPath, ...args], {
      cwd: root,
      env: { ...process.env, HAMUR_TEST_MARKER: marker },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    }),
  )
  hosts.push(host)
  let text = ""
  const decoder = new TextDecoder()
  for (const stream of [host.stdout, host.stderr]) {
    void (async () => {
      for await (const chunk of stream) text += decoder.decode(chunk, { stream: true })
    })()
  }
  return { host, output: () => text }
}

const linux = existsSync("/proc/self/environ")

/** The first start without `--config` writes the generated file and stops with the message. */
async function configWritten(root: string): Promise<void> {
  const first = start(root, ["host.ts"], "first")
  expect(await Promise.race([first.host.exited, Bun.sleep(60_000).then(() => "still running")])).not.toBe(
    "still running",
  )
  await until(
    async () => first.output(),
    (text) => text.includes(MISSING_CONFIG),
    "the missing-config message",
    first.output,
    10_000,
  )
}

async function startHost(root: string, marker: string) {
  const started = start(root, ["--config=.hamur/dev/bunfig.toml", "host.ts"], marker)
  const origin = (await until(
    async () => started.output().match(/host listening (\S+)/)?.[1],
    (value) => value !== undefined,
    "the host server",
    started.output,
  ))!
  return { ...started, origin }
}

function openSocket(url: string, origin: string, output: () => string): Promise<WebSocket> {
  const socket = new WebSocket(url, { headers: { origin } } as never)
  return new Promise<WebSocket>((opened, failed) => {
    socket.addEventListener("open", () => opened(socket))
    socket.addEventListener("error", () => failed(new Error("the socket " + url + " did not open\n" + output())))
    socket.addEventListener("close", () =>
      failed(new Error("the socket " + url + " closed before it opened\n" + output())),
    )
  })
}

test("a host started without the generated config gets the exact message, and the file is written for the next start", async () => {
  const root = await hostApp()
  const { host, output } = start(root, ["host.ts"], "none")
  const code = await Promise.race([host.exited, Bun.sleep(60_000).then(() => "still running")])
  expect(code).not.toBe("still running")
  await until(
    async () => output(),
    (text) => text.includes(MISSING_CONFIG),
    "the missing-config message",
    output,
    10_000,
  )
  expect(code).not.toBe(0)
  expect(output()).not.toContain("host listening")
  expect(existsSync(join(root, ".hamur/dev/bunfig.toml"))).toBe(true)
}, 120_000)

test("a companion process of the dev middleware starts after dev:ready", async () => {
  const root = await hostApp()
  const [ready, order] = [join(root, ".hamur/ready"), join(root, ".hamur/order")]
  const script =
    'const fs = require("node:fs"); fs.writeFileSync(process.env.ORDER, String(fs.existsSync(process.env.READY)));'
  await mkdir(join(root, "modules"), { recursive: true })
  await writeFile(
    join(root, "modules/order.ts"),
    `import { writeFileSync } from "node:fs";
import { defineModule, startDevProcess } from "hamur/kit";

export default defineModule({
  meta: { name: "order" },
  hooks: {
    "dev:ready": async () => {
      await Bun.sleep(500);
      writeFileSync(${JSON.stringify(ready)}, "");
    },
  },
  setup() {
    startDevProcess({ name: "order", command: process.execPath, args: ["-e", ${JSON.stringify(script)}], env: { ORDER: ${JSON.stringify(order)}, READY: ${JSON.stringify(ready)} } });
  },
});
`,
  )
  await writeFile(
    join(root, "hamur.config.ts"),
    'import order from "./modules/order.ts";\nimport { defineConfig } from ' +
      DEFINE_CONFIG +
      ';\nexport default defineConfig(() => ({ framework: "html", use: [order()] }));\n',
  )
  await configWritten(root)
  const { output, origin } = await startHost(root, "order")
  await (await fetch(origin + "/", { headers: { accept: "text/html" } })).body?.cancel()
  const seen = await until(
    () => readFile(order, "utf8").catch(() => ""),
    (text) => text !== "",
    "the companion process",
    output,
  )
  expect(seen).toBe("true")
}, 180_000)

test.skipIf(!linux)(
  "a host Bun.serve serves / from Hamur, /health and /other itself, upgrades Hamur's socket with null, and close() leaves no process",
  async () => {
    const root = await hostApp()
    await configWritten(root)

    const marker = process.pid + "-" + Math.random().toString(36).slice(2)
    const { host, output, origin } = await startHost(root, marker)

    const home = await until(
      () =>
        fetch(origin + "/", { headers: { accept: "text/html" } }).then(async (response) => ({
          status: response.status,
          text: await response.text(),
        })),
      (page) => page.status === 200,
      "the Hamur page",
      output,
    )
    expect(home.text).toContain("<h1>home from hamur</h1>")

    const health = await fetch(origin + "/health")
    expect({ status: health.status, text: await health.text() }).toEqual({ status: 200, text: "ok" })
    const other = await fetch(origin + "/other")
    expect({ status: other.status, text: await other.text() }).toEqual({ status: 200, text: "host /other " })
    const posted = await fetch(origin + "/other", { method: "POST", body: "the body" })
    expect(await posted.text()).toBe("host /other the body")
    const echoed = await fetch(origin + "/api/echo", { method: "POST", body: "to hamur" })
    expect({ status: echoed.status, text: await echoed.text() }).toEqual({ status: 200, text: "echo to hamur" })

    const reload = await openSocket(origin.replace(/^http/, "ws") + "/_hamur/reload", origin, output)
    reload.close()
    const own = await openSocket(origin.replace(/^http/, "ws") + "/host/socket", origin, output)
    const reply = new Promise<string>((received) =>
      own.addEventListener("message", (event) => received(String(event.data))),
    )
    own.send("ping")
    expect(await reply).toBe("own ping")
    own.close()

    const results = (await (await fetch(origin + "/host/results")).json()) as string[]
    expect(results).toContain("/ response")
    expect(results).toContain("/other undefined")
    expect(results).toContain("/_hamur/reload null")
    expect(results).not.toContain("/health response")

    await writeFile(
      join(root, "hamur.config.ts"),
      "import { defineConfig } from " +
        DEFINE_CONFIG +
        '\nexport default defineConfig(() => ({ framework: "html", app: { head: { title: "edited" } } }));\n',
    )
    const stale = await until(
      () => fetch(origin + "/").then(async (response) => ({ status: response.status, text: await response.text() })),
      (page) => page.status === 503,
      "the stale answer",
      output,
    )
    expect(stale.text).toBe(STALE)
    expect(await (await fetch(origin + "/health")).text()).toBe("ok")

    expect((await marked(marker, host.pid)).length).toBeGreaterThan(0)
    const listeners = async () => Number(await (await fetch(origin + "/host/exit-listeners")).text())
    const held = await listeners()
    expect(await (await fetch(origin + "/host/close")).text()).toBe("closed")
    expect(await listeners()).toBeLessThan(held)
    await until(
      () => marked(marker, host.pid),
      (left) => left.length === 0,
      "every process the dev middleware started to exit",
      output,
      10_000,
    )
    expect(host.exitCode).toBeNull()
    expect(await (await fetch(origin + "/")).text()).toBe("host / ")
  },
  180_000,
)

test("during a Hamur build error a host path stays the host's, and Hamur's page shows the error", async () => {
  const root = await hostApp('import "./missing-module.ts";\n\n' + HOME)
  await configWritten(root)
  const { output, origin } = await startHost(root, "build-error")
  const other = await fetch(origin + "/other", { headers: { accept: "text/html" } })
  expect({ status: other.status, text: await other.text() }).toEqual({ status: 200, text: "host /other " })
  const home = await fetch(origin + "/", { headers: { accept: "text/html" } })
  await home.body?.cancel()
  expect(home.status, output()).toBeGreaterThanOrEqual(500)
}, 180_000)

const upgrade = {
  upgrade: "websocket",
  connection: "Upgrade",
  "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
  "sec-websocket-version": "13",
}

async function startCli(root: string) {
  const cli = join(import.meta.dir, "../packages/hamur/bin/hamur.ts")
  const { output } = start(root, [cli, "dev", "--host", "0.0.0.0", "--port", "0"], "dev")
  return (await until(
    async () => output().match(/Local: (\S+)\/\n/)?.[1],
    (value) => value !== undefined,
    "hamur dev",
    output,
  ))!
}

test("the mounted host keeps malformed paths outside the base for HTTP and upgrades", async () => {
  const root = await hostApp()
  await Bun.write(
    join(root, "hamur.config.ts"),
    `
    import { defineConfig } from ${DEFINE_CONFIG}
    export default defineConfig(() => ({ framework: "html", app: { baseURL: "/docs/" } }))
  `,
  )
  await configWritten(root)
  const { origin } = await startHost(root, "malformed")
  for (const [path, status, marker] of [
    ["/files/caf%E9.pdf", 200, "host /files/caf%E9.pdf"],
    ["/docs%", 200, "host /docs%"],
    ["/docs/%", 403, "needs the dev token"],
    ["/docs/files/100%", 403, "needs the dev token"],
    ["/docs/_hamur/%", 403, "needs the dev token"],
    ["/_hamur/%", 403, "needs the dev token"],
  ] as const) {
    for (const socket of [false, true]) {
      const response = await fetch(origin + path, { headers: { via: "proxy", ...(socket ? upgrade : {}) } })
      expect(response.status, path).toBe(status)
      expect(await response.text(), path).toContain(marker)
    }
  }
}, 60_000)

test("dev mocks run before named app routes and functions with the access of the requested path", async () => {
  const root = await hostApp()
  await Bun.write(
    join(root, "hamur.config.ts"),
    `
    import { defineConfig } from ${DEFINE_CONFIG}
    export default defineConfig(() => ({ framework: "html", devServer: { handlers: [
      { route: "/", handler: "./mock.ts" },
      { route: "/_hamur", handler: "./functions.ts" },
    ] } }))
  `,
  )
  await Bun.write(
    join(root, "mock.ts"),
    `export default request =>
    request.url.endsWith("/auth/session") || request.url.endsWith("/private") ? new Response("auth mock") : undefined`,
  )
  await Bun.write(
    join(root, "functions.ts"),
    `export default request =>
    request.url.endsWith("/fn/mock") ? new Response("function mock") : undefined`,
  )
  await writeDoorFiles(root, {
    "GET /_hamur/auth/session": 'export default () => new Response("session")',
    "GET /**:rest": 'export default () => new Response("server route")',
  })
  const origin = await startCli(root)
  const device = (path: string) => fetch(origin + "/_hamur/" + path, { headers: { via: "proxy" } })
  const answers = []
  for (const path of ["auth/session", "fn/mock", "fn/other"]) answers.push(await (await device(path)).text())
  expect(answers).toEqual(["auth mock", "function mock", "server route"])
  expect((await device("private")).status).toBe(403)
  expect(await (await fetch(origin + "/_Hamur/other", { headers: { via: "proxy" } })).text()).toBe("server route")
}, 60_000)

test("compile_route keeps a missing page's 404 in a mounted host", async () => {
  const root = await hostApp()
  await configWritten(root)
  const { origin } = await startHost(root, "compile")
  const response = await fetch(origin + "/_hamur/dev/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", "mcp-protocol-version": "2025-11-25" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "compile_route", arguments: { path: "/missing" } },
    }),
  })
  expect(await response.json()).toHaveProperty("result.structuredContent.status", 404)
}, 60_000)

for (const baseURL of ["/", "/docs/"]) {
  for (const mode of ["hamur dev", "createDevMiddleware"]) {
    for (const insensitive of [false, true]) {
      test(`${mode} selects the same handler for HTTP and upgrades below ${baseURL} (${insensitive ? "case insensitive" : "default"})`, async () => {
        const root = await hostApp()
        await Bun.write(
          join(root, "hamur.config.ts"),
          `
        import { defineConfig } from ${DEFINE_CONFIG}
        export default defineConfig(() => ({
          framework: "html", app: { baseURL: "${baseURL}"${insensitive ? ", caseSensitive: false" : ""} },
          devServer: { handlers: [
            { route: "/_hamur/content/dev", handler: "./chunks.ts" },
            { route: "/", handler: "./other.ts" },
            { route: "/_hamur/private.svg", handler: "./other.ts" },
            { route: "/_hamur/fn/private", handler: "./other.ts" },
            { route: "/_hamur/components/private", handler: "./other.ts" },
            { route: "/_hamur/islands/private", handler: "./other.ts" },
          ] },
        }))
      `,
        )
        await Bun.write(
          join(root, "chunks.ts"),
          `export default request =>
        request.url.endsWith("/posts.json") ? new Response("posts") : undefined`,
        )
        await Bun.write(
          join(root, "other.ts"),
          `export default request =>
        request.url.endsWith("/next.json") ? new Response("next handler") : undefined`,
        )
        await Bun.write(join(root, "public/_hamur/logo.svg"), "logo")
        await Bun.write(join(root, "public/_hamur/private.svg"), "private")
        await Bun.write(join(root, "public/_hamur/100%.svg"), "percent")
        await Bun.write(join(root, "public/_hamur/content/dev/chunks/missing.json"), "public fallback")
        for (const path of ["fn/missing", "islands/Missing", "components/Missing"])
          await Bun.write(join(root, "public/_hamur", path), "public fallback")
        if (mode === "createDevMiddleware") await configWritten(root)
        const origin = mode === "hamur dev" ? await startCli(root) : (await startHost(root, "embedded")).origin
        const prefix = baseURL + "_hamur/"
        const local = await fetch(origin + prefix + "routes", { headers: { accept: "application/json" } })
        expect(await local.json()).toHaveProperty("pages")
        const outside = mode === "createDevMiddleware" && baseURL !== "/"
        const cases = [
          ["app", baseURL, 200, "home from hamur"],
          ["asset", prefix + "logo.svg", 200, "logo"],
          ["data", prefix + "private.svg", 403, "needs the dev token"],
          ["data", prefix + "privat%65.svg", 403, "needs the dev token"],
          ["data", prefix + "fn/private", 403, "needs the dev token"],
          ["data", prefix + "components/private", 403, "needs the dev token"],
          ["data", prefix + "islands/private", 403, "needs the dev token"],
          ["asset", prefix + "content/dev/chunks/posts.json", 200, "posts"],
          ["reload", "/_hamur/reload", 400, "WebSocket upgrade failed"],
          ["islands", prefix + "islands/Missing", 200, "public fallback"],
          ["components", prefix + "components/Missing", 200, "public fallback"],
          ["fn", prefix + "fn/missing", 200, "public fallback"],
          ["asset", prefix + "content/dev/chunks/next.json", 200, "next handler"],
          ["data", "/_hamur/reload?devtools=1", 403, "needs the dev token"],
          ["data", prefix + "routes", 403, "needs the dev token"],
          ["data", prefix + "unknown", 403, "needs the dev token"],
          ...(insensitive
            ? ([
                ["data", baseURL + "_Hamur/unknown", 403, "needs the dev token"],
                ["data", baseURL + "%5FHAMUR/routes", 403, "needs the dev token"],
                ["data", prefix + "privat%45.svg", 403, "needs the dev token"],
              ] as const)
            : []),
          ["data", prefix + "devtool%73/panel", 403, "needs the dev token"],
          ["data", prefix + "fn/name/", 403, "needs the dev token"],
          ["data", prefix + "fn//name", 403, "needs the dev token"],
          ["data", prefix + "%ZZ", 403, "needs the dev token"],
          [
            outside ? "host" : "data",
            "/files/%ZZ",
            outside ? 200 : 403,
            outside ? "host /files/%ZZ" : "needs the dev token",
          ],
          ["asset", prefix + "content/dev/chunks/missing.json", 404, "Not found"],
          ["asset", prefix + "100%25.svg", 200, "percent"],
          ["data", baseURL + "%5Fhamur/fn/name", 403, "needs the dev token"],
          ["data", prefix + "fn%2Fname", 403, "needs the dev token"],
          ["data", prefix + "fn/a%2Fb", 403, "needs the dev token"],
          ["data", prefix + "content/dev/chunks/a%2Fb.json", 403, "needs the dev token"],
          ["data", baseURL + "/_hamur/routes", 403, "needs the dev token"],
          ["data", "/%5fhamur/routes", 403, "needs the dev token"],
        ] as const
        for (const [kind, path, status, marker] of cases) {
          for (const socket of [false, true]) {
            const label = `${kind} ${path} ${socket ? "upgrade" : "HTTP"}`
            const answer = await fetch(origin + path, {
              headers: { "x-forwarded-for": "192.168.1.30", ...(socket ? upgrade : {}) },
              redirect: "manual",
            })
            if (socket && kind === "reload") {
              expect(answer.status, label).toBe(101)
              await answer.body?.cancel()
              continue
            }
            const body = await answer.text()
            expect(answer.status, label + " " + body.slice(0, 100)).toBe(status)
            expect(body, label).toContain(marker)
          }
        }
      }, 60_000)
    }
  }
}

test("a device reaches the methods and middleware named by addServer under the base", async () => {
  const root = await hostApp()
  const routes = [
    ["GET", "synced"],
    ["GET", "cms/search/**:path"],
    ["GET", "polar/return"],
    ["GET", "polar/download/**:path"],
    ["GET", "polar/invoice/**:path"],
    ["GET", "polar/fake/checkout/:id"],
    ["POST", "polar/fake/control"],
    ["POST", "reports"],
    ["POST", "polar/webhook"],
    ["GET", "auth/session"],
    ["DELETE", "auth/session"],
    ["GET", "auth/atproto/client-metadata.json"],
    ["GET", "cms/media/:file"],
    ["PUT", "cms/media/:file"],
    ["POST", "content/query"],
    ["GET", "icons/**:path"],
    ["GET", "image/**:path"],
    ["GET", "og/**:path"],
    ["GET", "i18n/:code"],
    ["POST", "scripts/p/**:path"],
  ]
  await Bun.write(
    join(root, "module.ts"),
    `
    import { addServer, addDevServerHandler, defineModule } from "hamur/kit"
    export default defineModule({meta:{name:"example"},setup(){
      addServer("./door.ts")
      addDevServerHandler({route:"/_Hamur/Vendor/Shared", handler: () => undefined})
      addDevServerHandler({route:"/_hamur/vendor/private", handler: () => undefined})
      addDevServerHandler({route:"/_hamur/vendor/enc%6Fded", handler: () => undefined})
      for (const route of ["/_hamur/content/dev", "/_hamur/qwik", "/_hamur/cms/extensions/dev.js"])
        addDevServerHandler({route, handler: () => new Response("asset")})
      addDevServerHandler({route:"/",handler: () => undefined})
    }})
  `,
  )
  await Bun.write(
    join(root, "door.ts"),
    `
    import { defineMiddleware, defineServer } from "hamur/server"
    export * from "./handlers.ts"
    export default defineServer({middleware:[{route:"/_hamur/vendor/**",handler:defineMiddleware(()=>new Response("ready"))}]})
  `,
  )
  await Bun.write(
    join(root, "handlers.ts"),
    'import { defineHandler } from "hamur/server"\n' +
      routes
        .map(
          ([method, path], index) =>
            `export const route${index} = defineHandler({route:"/_hamur/${path}", method:"${method}",raw:true,handler:()=>"ok"})`,
        )
        .join("\n"),
  )
  await Bun.write(
    join(root, "hamur.config.ts"),
    `
    import { defineConfig } from ${DEFINE_CONFIG}
    import example from "./module.ts"
    export default defineConfig(() => ({framework:"html", app:{baseURL:"/base/", caseSensitive:false}, use:[example()]}))
  `,
  )
  for (const path of ["body-a1b2c3d4.woff2", "cms/admin/index.js"])
    await Bun.write(join(root, "public/_hamur", path), "file")
  const origin = await startCli(root)
  const status = async (path: string, method = "GET") => {
    const response = await fetch(origin + path, { method, headers: { via: "proxy" } })
    await response.body?.cancel()
    return response.status
  }
  const check = (path: string, method = "GET") => status("/base/_hamur/" + path, method)
  for (const path of [
    "/base/_hamur/devtoolsx",
    "/base/_hamur/routes-x",
    "/_hamur/devtools/",
    "/_hamur/dev/mcp",
    "/base/_hamur/tasks",
    "/base/_hamur/tasks/seed",
    "/base/_hamur/devtools/",
    "/base/_hamur/devtools",
    "/base/_hamur/devtools/api/tabs",
    "/base/_hamur/open-in-editor",
    "/base/_hamur/routes",
    "/base/_hamur/inspect",
    "/base/_hamur/dev/mcp",
    "/_hamur/logs",
    "/_hamur/overlay",
    "/_hamur/reload?devtools=1",
    "/base/_hamur/content/dev/errors.json",
    "/base/_hamur/devtool%73/api/db/query",
    "/base/%5Fhamur/devtools/api/storage/item",
    "/base/_hamur/devtools%2Fapi/storage/mounts",
    "/%5Fhamur/logs",
    "/_hamur/reloa%64?devtools=1",
    "/base/_hamur/%6Fpen-in-editor",
    "/base/%E0%A4%A/x",
  ])
    expect(await status(path), path).toBe(403)
  expect(await check("tasks/seed", "POST")).toBe(403)
  expect(await check("ta%73ks/echo", "POST")).toBe(403)
  expect(await check("vendor/status")).toBe(200)
  expect(await status("/base/_Hamur/Vendor/Status")).toBe(200)
  expect(await status("/base/_Hamur/Vendor/Private")).toBe(403)
  expect(await check("vendor/privat%45")).toBe(403)
  expect(await check("vendor/shared")).toBe(403)
  expect(await check("vendor/private")).toBe(403)
  expect(await check("vendor/priva%74e")).toBe(403)
  expect(await check("vendor/enc%6Fded")).toBe(403)
  expect(await check("cms/media/a%2Fb")).toBe(200)
  expect(await check("cms/media/item/")).toBe(200)
  expect(await check("cms/med%69a/item")).toBe(200)
  expect(await check("cms/admin/index.js", "POST")).toBe(403)
  expect(await check("auth/session", "HEAD")).toBe(200)
  expect(await check("auth/session", "PATCH")).toBe(403)
  for (const path of [
    "body-a1b2c3d4.woff2",
    "synced",
    "auth/session",
    "auth/atproto/client-metadata.json",
    "cms/media/42.png",
    "cms/search/news.a.json",
    "cms/admin/index.js",
    "cms/extensions/dev.js",
    "content/dev/chunks/posts.json",
    "content/dev/search/pages.json",
    "icons/tabler.json",
    "image/w_32/photo.webp",
    "og/post.a.png",
    "i18n/tr",
    "qwik/abc.js",
    "polar/return",
    "polar/download/a",
    "polar/invoice/a",
    "polar/fake/checkout/123",
  ])
    expect(await check(path), path).toBe(200)
  for (const path of ["reports", "content/query", "scripts/p/ga/collect", "polar/webhook"])
    expect(await check(path, "POST"), path).toBe(200)
  expect(await check("polar/fake/control", "POST")).toBe(403)
  expect(await check("cms/media/a", "PUT")).toBe(200)
  expect(await check("auth/session", "DELETE")).toBe(200)
  for (const path of [
    "tasks",
    "content/dev/errors.json",
    "content/refresh",
    "devtools/api/mail/render",
    "polar/fake/control",
    "cms/other",
    "unregistered.js",
  ])
    expect(await check(path), path).toBe(403)
  expect(await check("content/dev/chunks/posts.json", "POST")).toBe(403)
}, 60_000)

test("a watched source finishes updating an icon before the first matching request reads it", async () => {
  const root = await hostApp()
  const icon = new Uint8Array(22)
  icon.set([0, 0, 1, 0, 1, 0, 16, 16])
  await Bun.write(join(root, "app/favicon.ico"), icon)
  const source = join(root, "icons/source.ico")
  await Bun.write(source, icon)
  await Bun.write(
    join(root, "hamur.config.ts"),
    `
    import { defineConfig } from ${DEFINE_CONFIG}
    import { defineModule, addDevServerHandler, addWatchDir } from "hamur/kit"
    const icons = defineModule({ meta: { name: "icons" }, setup(_, hamur) {
      addDevServerHandler({ route: "/", handler: () => undefined })
      addWatchDir("icons")
      hamur.hooks.hook("dev:change", async ({ file }) => {
        if (!file.endsWith("source.ico")) return
        await Bun.sleep(200)
        await Bun.write(hamur.options.rootDir + "/app/favicon.ico", Bun.file(file))
      })
    } })
    export default defineConfig(() => ({ framework: "html", use: [icons()] }))
  `,
  )
  const origin = await startCli(root)
  const read = async () => (await fetch(origin + "/favicon.ico")).bytes()
  expect(await read()).toEqual(icon)
  icon[7] = 32
  await Bun.write(source, icon)
  expect(await read()).toEqual(icon)
}, 60_000)

const moduleAccess = {
  "auth-html": {
    public: ["GET auth/session", "HEAD auth/session", "DELETE auth/session", "GET auth/atproto/client-metadata.json"],
    data: ["PATCH auth/session"],
  },
  "content-basic": {
    public: [
      "POST content/query",
      "GET content/dev/chunks/blog.json",
      "HEAD content/dev/chunks/blog.json",
      "GET content/dev/search/blog.json",
      "HEAD content/dev/search/blog.json",
    ],
    data: [
      "GET content/dev/errors.json",
      "POST content/dev/chunks/blog.json",
      "GET content/refresh",
      "POST content/refresh",
      "POST content/refres%68",
    ],
  },
  "image-endpoint": { public: ["GET image/w_320/missing.png", "HEAD image/w_320/missing.png"] },
  "icon-endpoint": { public: ["GET icons/brand.json", "HEAD icons/brand.json"] },
  "i18n-remote": { public: ["GET i18n/fr", "HEAD i18n/fr"] },
  "qwik-dev": {
    public: ["GET qwik/example.js", "HEAD qwik/example.js"],
    data: ["POST qwik/example.js", "GET qwik/unknown"],
  },
  "scripts-registry": {
    public: ["GET scripts/p/unknown/event", "HEAD scripts/p/unknown/event", "POST scripts/p/unknown/event"],
  },
  "module-libraries": {
    public: [
      "GET cms/media/item",
      "HEAD cms/media/item",
      "PUT cms/media/item",
      "GET cms/domains/check",
      "GET cms/search/pages.a.json",
      "HEAD cms/search/pages.a.json",
      "GET cms/extensions/dev.js",
      "HEAD cms/extensions/dev.js",
      "GET og/missing.png",
      "HEAD og/missing.png",
      "POST polar/webhook",
      "GET polar/download/item",
      "GET polar/invoice/item",
      "GET polar/return",
      "HEAD polar/return",
      ...["checkout", "portal", "invoice", "download"].flatMap((page) =>
        ["GET", "POST"].map((method) => `${method} polar/fake/${page}/missing`),
      ),
    ],
    data: [
      "POST cms/extensions/dev.js",
      "POST polar/fake/control",
      "GET devtools/",
      "HEAD devtools/",
      ...[
        "tabs",
        "overview",
        "routes",
        "server-routes",
        "config",
        "config/reveal",
        "spans",
        "hooks",
        "plugins",
        "modules",
        "virtual",
        "assets",
        "analyze/example",
        "processes",
        "tasks/runs",
        "tasks/pending",
        "storage/mounts",
        "storage/keys",
        "storage/item",
        "authz/decisions",
        "authz/policies",
        "db/tables",
        "db/rows",
        "db/migrations",
        "polar/overview",
        "unknown",
      ].map((path) => "GET devtools/api/" + path),
      ...[
        "config/runtime",
        "config/reset",
        "assets",
        "analyze",
        "processes/example/restart",
        "processes/example/kill",
        "tasks/cancel",
        "rpc/devtools:overview",
        "authz/explain",
        "db/query",
        "mail/render",
        "polar/act",
      ].map((path) => "POST devtools/api/" + path),
      "PUT devtools/api/storage/item",
      "DELETE devtools/api/storage/item",
    ],
  },
}

for (const [fixture, access] of Object.entries(moduleAccess)) {
  test(`device access to the module routes of ${fixture}`, async () => {
    const root = await copyFixture(fixture)
    roots.push(root)
    if (fixture === "auth-html" || fixture === "module-libraries")
      await Bun.write(
        join(root, ".env"),
        "HAMUR_KEY=" + Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url"),
      )
    if (fixture === "auth-html") {
      const door = join(root, "server/index.ts")
      await Bun.write(door, (await readFile(door, "utf8")) + '\nexport { loginAtproto } from "./atproto.ts"\n')
      await Bun.write(
        join(root, "server/atproto.ts"),
        `
        import { oauthAtproto } from "@hamur/auth/server"
        import { defineHandler } from "hamur/server"
        export const loginAtproto = defineHandler({ route: "/auth/bluesky", method: "GET", raw: true,
          handler: oauthAtproto({ clientMetadata: { client_name: "Example" }, onSuccess: () => new Response("ok") }) })
      `,
      )
    }
    if (fixture === "module-libraries") {
      const config = join(root, "hamur.config.ts")
      await Bun.write(
        config,
        (await readFile(config, "utf8"))
          .replace("  storage:", '  framework: "html", storage:')
          .replace("cms()", 'cms({ extensions: ["./panel.ts"] })')
          .replace("    tailwind(),", ""),
      )
      await Bun.write(
        join(root, "panel.ts"),
        'import { defineCmsExtension } from "@hamur/cms/client"; export default defineCmsExtension({ name: "panel" })',
      )
      await Bun.write(join(root, "app/plugins/styles.ts"), "export default () => {}")
      await Bun.write(join(root, "app/pages/index.ts"), HOME)
    }
    const origin = await startCli(root)
    for (const [kind, requests] of Object.entries(access)) {
      for (const entry of requests) {
        const [method, path] = entry.split(" ")
        const response = await fetch(origin + "/_hamur/" + path, {
          method,
          headers: { via: "proxy" },
          redirect: "manual",
        })
        const text = await response.text()
        const denied = response.status === 403 && (method === "HEAD" || text.includes("needs the dev token"))
        expect(denied, entry + " " + response.status).toBe(kind === "data")
      }
    }
  }, 90_000)
}

for (const mode of ["hamur dev", "createDevMiddleware"]) {
  test(`${mode} checks both spellings of the content refresh route before its server handler`, async () => {
    const root = await copyFixture("content-basic")
    roots.push(root)
    if (mode === "createDevMiddleware") {
      await Bun.write(join(root, "host.ts"), HOST)
      await configWritten(root)
    }
    const origin = mode === "hamur dev" ? await startCli(root) : (await startHost(root, "content")).origin
    for (const path of ["refresh", "refres%68"]) {
      const url = origin + "/_hamur/content/" + path
      const device = await fetch(url, { method: "POST", headers: { via: "proxy" } })
      expect(device.status, path).toBe(403)
      expect(await device.text()).toContain("needs the dev token")
      expect((await fetch(url, { method: "POST" })).status, path).toBe(204)
    }
  }, 90_000)
}

test("dev access follows case-insensitive middleware under the app base", async () => {
  const root = await hostApp()
  await Bun.write(join(root, "server/customer.ts"), 'export default () => ({ id: "reader" })')
  await Bun.write(
    join(root, "hamur.config.ts"),
    `
    import { defineConfig } from ${DEFINE_CONFIG}
    import db from "@hamur/db"
    import polar from "@hamur/polar"
    export default defineConfig(() => ({
      framework: "html",
      app: { caseSensitive: false, baseURL: "/shop/" },
      use: [db({ migrate: "start" }), polar({ customer: "server/customer.ts", products: { book: { benefits: ["book"] } } })],
    }))
  `,
  )
  const origin = await startCli(root)
  const control = (path: string, remote = true) =>
    fetch(origin + "/shop/" + path, {
      method: "POST",
      headers: { "content-type": "application/json", ...(remote ? { via: "proxy" } : {}) },
      body: JSON.stringify({ method: "reset", args: [] }),
    })
  const canonical = "_hamur/polar/fake/control"
  expect((await control(canonical, false)).status).toBe(200)
  for (const path of [canonical, "_Hamur/polar/fake/x/" + canonical, "_hamur/Polar/fake/Control"]) {
    const response = await control(path)
    expect(response.status, path + " " + (await response.text())).toBe(403)
  }
  for (const path of ["_Hamur/unknown", "%5FHAMUR/routes", "_hamur/DevTools/panel"]) {
    const response = await fetch(origin + "/shop/" + path, { headers: { via: "proxy" } })
    expect(response.status, path).toBe(403)
  }
}, 60_000)
