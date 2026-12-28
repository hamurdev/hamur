import { expect, test } from "bun:test"
import { link, mkdir, mkdtemp, rename, rm, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, dirname } from "node:path"
import { linkPackages } from "./utils/app.ts"
import { stopProcess } from "./utils/processes.ts"

const cli = join(import.meta.dir, "../packages/hamur/bin/hamur.ts")
for (const setup of [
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
  test(`generated directories support ${setup} across runs`, async () => {
    const base = await mkdtemp(join(tmpdir(), "hamur-generated-"))
    let root = join(base, "apps/site")
    try {
      await mkdir(root, { recursive: true })
      await linkPackages(root)
      await Bun.write(
        join(root, setup === "srcDir root" ? "pages/index.ts" : "app/pages/index.ts"),
        'export default () => "ready"',
      )
      await Bun.write(
        join(root, "hamur.config.ts"),
        `import {defineConfig} from ${JSON.stringify(join(import.meta.dir, "../packages/hamur/src/config/use.ts"))}
export default defineConfig(()=>({framework:"html",${setup === "srcDir root" ? 'srcDir:".",buildDir:"generated"' : setup === "../../dist" ? 'outputDir:"../../dist"' : ""}}))`,
      )
      const target = setup === "nested" ? join(root, "generated/deep") : join(base, "disk")
      if (setup === "root") {
        await symlink(root, join(base, "link"))
        root = join(base, "link")
      } else if (setup === "restored") {
        await Bun.write(target, "{}")
        await mkdir(join(root, ".hamur"))
        await link(target, join(root, ".hamur/tsconfig.json"))
      } else if (setup !== "../../dist" && setup !== "srcDir root") {
        const dir = join(root, setup === "nested" ? ".hamur" : setup)
        await mkdir(dirname(dir), { recursive: true })
        if (setup === "node_modules") await rename(dir, target)
        await Bun.write(join(target, "keep"), "keep")
        await symlink(target, dir)
      }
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
