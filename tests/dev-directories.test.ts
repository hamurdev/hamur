import { expect, test } from "bun:test"
import { link, mkdir, mkdtemp, rename, rm, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, dirname } from "node:path"
import { linkPackages } from "./utils/app.ts"
import { stopProcess } from "./utils/processes.ts"

const cli = join(import.meta.dir, "../packages/hamur/bin/hamur.ts")
const layerFolders = ["modules", "shared", "sites", "app", "server", "public"]
for (const setup of [
  ...layerFolders,
  "node_modules",
  "node_modules/.cache",
  ".hamur",
  "nested",
  ".output",
  "node_modules/.cache/hamur",
  "../../dist",
  "root",
  "restored",
  "srcDir root",
]) {
  test(`generated directories check ${setup} across runs`, async () => {
    const base = await mkdtemp(join(tmpdir(), "hamur-generated-"))
    const layer = layerFolders.includes(setup)
    let root = join(base, layer ? setup : "apps", "site")
    try {
      await mkdir(root, { recursive: true })
      await linkPackages(root)
      await Bun.write(
        join(root, setup === "srcDir root" ? "pages/index.ts" : "app/pages/index.ts"),
        'export default () => "ready"',
      )
      const config = JSON.stringify(join(import.meta.dir, "../packages/hamur/src/config/use.ts"))
      if (layer)
        await Bun.write(
          join(base, "hamur.config.ts"),
          `import {defineConfig} from ${config}
export default defineConfig(() => ({}))`,
        )
      await Bun.write(
        join(root, "hamur.config.ts"),
        `import {defineConfig} from ${config}
${layer ? 'import base from "../../hamur.config.ts"' : ""}
export default defineConfig(()=>({framework:"html",${layer ? "use:[base()]" : setup === "srcDir root" ? 'srcDir:".",buildDir:"generated"' : setup === "../../dist" ? 'outputDir:"../../dist"' : ""}}))`,
      )
      const target = setup === "nested" ? join(root, "generated/deep") : join(base, "disk")
      if (setup === "root") {
        await symlink(root, join(base, "link"))
        root = join(base, "link")
      } else if (setup === "restored") {
        await Bun.write(target, "{}")
        await mkdir(join(root, ".hamur"))
        await link(target, join(root, ".hamur/tsconfig.json"))
      } else if (!layer && setup !== "../../dist" && setup !== "srcDir root") {
        const dir = join(root, setup === "nested" ? ".hamur" : setup)
        await mkdir(dirname(dir), { recursive: true })
        if (setup === "node_modules") await rename(dir, target)
        await Bun.write(join(target, "keep"), "keep")
        await symlink(target, dir)
      }
      const keep = join(root, ".output/public/keep.txt")
      if (setup === "public") await Bun.write(keep, "keep")
      for (const command of ["typegen", "build", "dev", "typegen", "build", "dev"]) {
        const dev = command === "dev"
        const proc = Bun.spawn([process.execPath, cli, command, root, ...(dev ? ["--port", "0"] : [])], {
          cwd: root,
          env: process.env,
          stdout: "pipe",
          stderr: "pipe",
        })
        const errors = new Response(proc.stderr).text()
        let output = ""
        try {
          for await (const chunk of proc.stdout) {
            output += new TextDecoder().decode(chunk)
            if (dev && output.includes("Local:")) break
          }
          if (dev && output.includes("Local:")) continue
          if (command === "build" && (setup === "server" || setup === "public")) {
            expect(await proc.exited).toBe(1)
            expect(await errors).toContain(setup === "server" ? "HAMUR_E1371" : "HAMUR_E1511")
            if (setup === "public") expect(await Bun.file(keep).text()).toBe("keep")
            continue
          }
          expect(await proc.exited, output + (await errors)).toBe(0)
          expect(dev).toBe(false)
        } finally {
          await stopProcess(proc)
        }
      }
    } finally {
      await rm(base, { recursive: true, force: true })
    }
  }, 90000)
}
