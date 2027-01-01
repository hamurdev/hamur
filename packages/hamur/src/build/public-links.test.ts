import { afterEach, expect, spyOn, test } from "bun:test"
import { chmod, lstat, mkdir, readlink, symlink, unlink } from "node:fs/promises"
import { join, sep } from "node:path"
import { createApp, type FakeApp } from "../../../../tests/utils/app.ts"
import { createDevAssets } from "../dev/assets.ts"
import { build } from "./build.ts"
import { createContext } from "./context.ts"
import * as guard from "./import-guard.ts"

const apps: FakeApp[] = []
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.cleanup()))
})

async function fixture() {
  const app = await createApp(
    {
      "app/pages/index.ts": 'export default () => ""',
      "layers/base/hamur.config.ts": 'import {defineConfig} from "hamur"; export default defineConfig(() => ({}))',
      "layers/base/public/robots.txt": "layer",
      "layers/base/public/label.txt": "layer",
      "public/override.txt": "app",
      "public/robots.txt": "app",
      "server/mail.html": "mail",
      "server/docs/x.txt": "doc",
      "shared/x.txt": "shared",
    },
    'import {defineConfig} from "hamur";import base from "./layers/base/hamur.config.ts";export default defineConfig(() => ({framework:"fake",use:[base()]}))',
  )
  apps.push(app)
  const hamur = await createContext({ rootDir: app.root })
  const src = (file: string) => join(app.root, "public", file)
  const out = (file: string) => join(hamur.options.outputDir, "public", file)
  return { app, hamur, src, out }
}

test("an app replaces a read-only public file in a layer", async () => {
  const { app, hamur, out } = await fixture()
  expect(hamur.options.layers).toHaveLength(1)
  await symlink("label.txt", join(app.root, "layers/base/public/override.txt"))
  await chmod(join(app.root, "layers/base/public/robots.txt"), 0o444)
  await build(hamur)
  expect(await Bun.file(out("robots.txt")).text()).toBe("app")
  expect(await Bun.file(out("override.txt")).text()).toBe("app")
  expect(await Bun.file(join(app.root, "layers/base/public/label.txt")).text()).toBe("layer")
})

test("public copies keep file and empty folder modes", async () => {
  const { hamur, src, out } = await fixture()
  await mkdir(src("empty"), { mode: 0o700 })
  await chmod(src("robots.txt"), 0o600)
  await build(hamur)
  expect((await lstat(out("robots.txt"))).mode & 0o777).toBe(0o600)
  expect((await lstat(out("empty"))).mode & 0o777).toBe(0o700)
})

for (const target of ["../absent", "../shared", "../shared/x.txt", "robots.txt"])
  test("public keeps the link to " + target, async () => {
    const { hamur, src, out } = await fixture()
    await symlink(target, src("link"))
    await build(hamur)
    expect(await readlink(out("link"))).toBe(src(target))
  })

for (const [target, request] of [
  ["../server/mail.html", "link"],
  ["../server", "link/mail.html"],
  ["../server/docs", "link/x.txt"],
  ["..", "link/server/mail.html"],
] as const) {
  for (const dev of [false, true])
    test("public refuses " + target + ", dev " + dev, async () => {
      const { hamur, src } = await fixture()
      await symlink(target, src("link"))
      if (dev) {
        const response = await createDevAssets(hamur).public(new Request("http://localhost/" + request))
        expect(response?.status).toBe(403)
        expect(await response?.text()).toContain("public/" + request)
      } else await expect(build(hamur)).rejects.toThrow(/HAMUR_E1371.*public\/link/)
    })
}

test("public keeps a link to a folder with an unreadable subfolder", async () => {
  const { hamur, src, out } = await fixture()
  const folder = src("../shared/closed")
  await mkdir(folder, { mode: 0 })
  // Restore access after the copy so the preset can inventory the output.
  hamur.hooks.hook("build:manifest", () => chmod(folder, 0o700))
  await symlink("../shared", src("link"))
  try {
    await build(hamur)
    expect(await readlink(out("link"))).toBe(src("../shared"))
  } finally {
    await chmod(folder, 0o700)
  }
})

for (const path of ["docs/photo.server.jpg", "node_modules/theme/server/logo.svg"])
  test("public checks nested names below a linked folder including " + path, async () => {
    const { app, hamur, src } = await fixture()
    await app.write("shared/" + path, "image")
    await symlink("../shared", src("link"))
    await expect(build(hamur)).rejects.toThrow("public/link/" + path)
  })

test("public refuses a link in a nested folder and in a layer", async () => {
  const { app, hamur, src } = await fixture()
  await mkdir(src("one/two"), { recursive: true })
  await symlink("../../../server/mail.html", src("one/two/link"))
  await expect(build(hamur)).rejects.toThrow(/HAMUR_E1371.*public\/one\/two\/link/)
  await unlink(src("one/two/link"))
  await symlink("../../../server", join(app.root, "layers/base/public/link"))
  await expect(build(hamur)).rejects.toThrow(/HAMUR_E1371.*layers\/base\/public\/link/)
})

test("the link check does not run for each real file of public", async () => {
  const { app, hamur, src, out } = await fixture()
  for (let i = 0; i < 20; i++) await app.write(`public/photos/${i}.txt`, String(i))
  await symlink("robots.txt", src("link"))
  const check = spyOn(guard, "checkBrowserFile")
  try {
    await build(hamur)
    const asked = check.mock.calls.filter(([, , options]) => options?.publicDir).map(([, file]) => file)
    expect(asked).toContain(src("link"))
    expect(asked.filter((file) => file.startsWith(src("photos") + sep))).toEqual([])
  } finally {
    check.mockRestore()
  }
  expect(await Bun.file(out("photos/19.txt")).text()).toBe("19")
})
