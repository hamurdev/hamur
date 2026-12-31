import { afterEach, expect, test } from "bun:test"
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { createContext } from "../../hamur/src/build/context.ts"
import { writeDevBunfig } from "../../hamur/src/dev/bunfig.ts"
import { openDevConfig } from "../../hamur/src/dev/plan.ts"
import { runDev } from "../../hamur/src/dev/runner.ts"
import { baseline } from "../../hamur/src/dev/stamps.ts"
import { kitState } from "../../hamur/src/kit/context.ts"
import { createApp, linkPackages } from "../../../tests/utils/app.ts"
import module from "./index.ts"
import { posix } from "../../../tests/utils/paths.ts"

const DEFINE_CONFIG = JSON.stringify(join(import.meta.dir, "../../hamur/src/config/use.ts"))

const cleanup: Array<() => Promise<void>> = []

afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
})

async function mailApp(serve = false) {
  const config = `import mail from "@hamur/mail";
import { defineConfig } from ${DEFINE_CONFIG}\nexport default defineConfig(() => ({ framework: "fake", preset: "bun", use: [mail({ from: "Acme <hello@acme.dev>" })], site: { url: "https://acme.dev" } }));`
  const app = await createApp({ "app/pages/index.ts": `export default () => "home";` }, config)
  cleanup.push(app.cleanup)
  await linkPackages(app.root)
  const options = { rootDir: app.root, overrides: { use: [module()] } }
  if (serve) {
    await writeDevBunfig(app.root, join(app.root, ".hamur/dev"))
    const parts = await runDev(options, await openDevConfig(options, await baseline(options)), { embedded: true })
    cleanup.push(parts.close)
    return { app, dev: parts.hamur }
  }
  const dev = await createContext({ ...options, dev: true })
  cleanup.push(() => dev.hooks.callHook("close"))
  return { app, dev }
}

const record = (subject: string) =>
  JSON.stringify({
    id: "1@acme.dev",
    date: "2026-12-03T10:00:00.000Z",
    from: "Acme <hello@acme.dev>",
    to: ["Ada <ada@x.dev>"],
    cc: [],
    bcc: [],
    subject,
    html: "<p>Hi</p>",
    text: "Hi",
    headers: {},
    attachments: [],
  })

test("hamur dev registers the mail tab, its RPCs and the dev door; a build has none of them", async () => {
  const { app, dev } = await mailApp()
  const tab = kitState(dev).devtools.tabs.find(({ name }) => name === "mail")!
  expect(tab.module).toBe("mail")
  expect(tab.view).toEqual({ type: "module", entry: join(import.meta.dir, "devtools.ts") })
  for (const name of ["mail:list", "mail:message", "mail:templates", "mail:render"])
    expect(kitState(dev).devtools.rpc.get(name)).toBeDefined()
  expect(posix(kitState(dev).serverDoors.find((door) => door.name === "mail")!.file)).toEndWith(
    "/mail/src/server/door-dev.ts",
  )
  const built = await createContext({ rootDir: app.root, dev: false, overrides: { use: [module()] } })
  expect(kitState(built).devtools.tabs).toEqual([])
  expect(posix(kitState(built).serverDoors.find((door) => door.name === "mail")!.file)).toEndWith(
    "/mail/src/server/door.ts",
  )
})

test("mail:list and mail:message read the outbox, and a name outside it is refused", async () => {
  const { app, dev } = await mailApp()
  const dir = join(app.root, ".hamur/mail")
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, "2026-12-03T10-00-00.000Z-1.json"), record("Welcome"))
  await writeFile(join(dir, "2026-12-03T10-00-00.000Z-1.eml"), "Subject: Welcome\r\n")
  await writeFile(join(app.root, "secret.json"), record("Outside"))
  await writeFile(join(app.root, "secret.eml"), "outside")
  const rpc = kitState(dev).devtools.rpc
  const list = (await rpc.get("mail:list")!.call(undefined)) as {
    transport: string
    messages: Array<{ subject: string; name: string }>
  }
  expect(list.transport).toBe("outbox")
  expect(list.messages.map((message) => message.subject)).toEqual(["Welcome"])
  const found = (await rpc.get("mail:message")!.call({ name: list.messages[0]!.name })) as {
    record: { subject: string }
    eml: string
  }
  expect(found.record.subject).toBe("Welcome")
  expect(found.eml).toBe("Subject: Welcome\r\n")
  await expect(rpc.get("mail:message")!.call({ name: "../../secret" })).rejects.toThrow("No message")
})

test("the outbox pushes devtools:mail to the devtools sockets when a message lands", async () => {
  const { app, dev } = await mailApp(true)
  const pushed = Promise.withResolvers<string>()
  kitState(dev).devChannel.broadcast = (text, to) => pushed.resolve(`${to}:${text}`)
  const dir = join(app.root, ".hamur/mail")
  await writeFile(join(dir, "2026-12-03T10-00-00.000Z-1.json"), record("Welcome"))
  const event = await pushed.promise
  expect(event).toStartWith('devtools:{"type":"custom","event":"devtools:mail"')
  expect(event).toContain('"subject":"Welcome"')

  const edited = Promise.withResolvers<string>()
  kitState(dev).devChannel.broadcast = (text) => edited.resolve(text)
  await writeFile(join(dir, "2026-12-03T10-00-00.000Z-1.json"), record("Updated"))
  expect(await edited.promise).toContain('"subject":"Updated"')
})

test("the outbox reports a message written as another directory watch opens", async () => {
  const { app, dev } = await mailApp(true)
  const pushed = Promise.withResolvers<string>()
  kitState(dev).devChannel.broadcast = (text) => pushed.resolve(text)
  const file = join(app.root, ".hamur/mail/2026-12-03T10-00-00.000Z-1.json")
  const changed = Promise.withResolvers<void>()
  dev.hooks.hook("dev:change", (change) => {
    if (change.file === file) changed.resolve()
  })
  await mkdir(join(app.root, "notes"))
  await writeFile(file, record("Welcome"))
  expect(await pushed.promise).toContain('"subject":"Welcome"')
  await changed.promise
}, 2_000)

test("mail:render posts the template and props to the dev door and answers its html and text", async () => {
  const { dev } = await mailApp()
  const render = kitState(dev).devtools.rpc.get("mail:render")!
  await expect(render.call({ template: "Welcome" })).rejects.toThrow("not serving yet")
  const seen: Array<{ path: string; body: unknown }> = []
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      seen.push({ path: new URL(request.url).pathname, body: await request.json() })
      return Response.json({ html: "<p>Hello Ada</p>", text: "Hello Ada" })
    },
  })
  try {
    await dev.hooks.callHook("dev:ready", { url: server.url.href })
    expect(await render.call({ template: "Welcome", props: { name: "Ada" } })).toEqual({
      html: "<p>Hello Ada</p>",
      text: "Hello Ada",
    })
    expect(seen).toEqual([
      { path: "/_hamur/devtools/api/mail/render", body: { template: "Welcome", props: { name: "Ada" } } },
    ])
  } finally {
    await server.stop(true)
  }
})
