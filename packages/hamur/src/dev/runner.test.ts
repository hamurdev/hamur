import { expect, test } from "bun:test"
import { createApp } from "../../../../tests/utils/app.ts"
import { defineModule } from "../kit/module.ts"
import { addBuildLogSink } from "../log/index.ts"
import { openDevConfig } from "./plan.ts"
import { isRestartFile, runDev } from "./runner.ts"

test.each(["modules failed", "HAMUR_E1176"])("a failed embedded start awaits cleanup and keeps %s", async (message) => {
  const cwd = process.cwd()
  const app = await createApp({
    "app/pages/index.ts": 'export default () => "home"',
    "dev/mock.ts": "export const handler = () => undefined",
  })
  let closed = 0
  const resource = defineModule({
    meta: { name: "resource" },
    setup(_options, hamur) {
      if (message === "modules failed")
        hamur.hooks.hook("modules:done", () => {
          throw new Error(message)
        })
      hamur.hooks.hook("close", async () => {
        await Bun.sleep(0)
        closed++
        throw new Error("resource still busy")
      })
    },
  })
  const options = {
    rootDir: app.root,
    overrides: { use: [resource()], devServer: { handlers: [{ route: "/__mock/", handler: "./dev/mock.ts" }] } },
  }
  const logs: string[] = []
  const remove = addBuildLogSink({ write: (record) => void logs.push(record.msg) })
  try {
    const start = await openDevConfig(options, {})
    await expect(runDev(options, start, { embedded: true })).rejects.toThrow(message)
    expect(closed).toBe(1)
    expect(logs).toContain("dev cleanup failed: resource still busy")
  } finally {
    remove()
    process.chdir(cwd)
    await app.cleanup()
  }
})

const ROOT = "/app"
const LAYER = "/layers/base"
const roots = new Set([ROOT, LAYER])

test.each(["package.json", "bun.lock", "bun.lockb", "hamur.config.ts", "bunfig.toml"])(
  "%s in rootDir restarts hamur dev",
  (name) => {
    expect(isRestartFile(`${ROOT}/${name}`, ROOT, roots)).toBe(true)
  },
)

test.each([
  "/app/app/package.json",
  "/app/node_modules/x/package.json",
  "/layers/base/package.json",
  "/app/app/bun.lock",
])("%s does not restart hamur dev", (file) => {
  expect(isRestartFile(file, ROOT, roots)).toBe(false)
})

test("a layer's hamur.config.ts restarts hamur dev", () => {
  expect(isRestartFile(`${LAYER}/hamur.config.ts`, ROOT, roots)).toBe(true)
})

test("with --config the root's own hamur.config.ts restarts nothing, a layer's still does", () => {
  expect(isRestartFile(`${ROOT}/hamur.config.ts`, ROOT, roots, ROOT)).toBe(false)
  expect(isRestartFile(`${ROOT}/bunfig.toml`, ROOT, roots, ROOT)).toBe(true)
  expect(isRestartFile(`${LAYER}/hamur.config.ts`, ROOT, roots, ROOT)).toBe(true)
})

test("ignore files restart either root with --config, dependency files only the app", () => {
  for (const root of roots) {
    expect(isRestartFile(`${root}/.hamurignore`, ROOT, roots, ROOT)).toBe(true)
    expect(isRestartFile(`${root}/bun.lock`, ROOT, roots, ROOT)).toBe(root === ROOT)
  }
})
