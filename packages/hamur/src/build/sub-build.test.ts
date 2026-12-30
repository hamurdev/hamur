import { expect, test } from "bun:test"
import { join } from "node:path"
import { createApp } from "../../../../tests/utils/app.ts"
import { createContext } from "./context.ts"
import { scriptPolicy } from "./page-script.ts"

test.each(["entry", "roots", "deny", "denied", "css"] as const)(
  "the child checks its browser job before bundling: %s",
  async (missing) => {
    const app = await createApp({
      "app/pages/index.ts": 'export default () => ""',
      "app/theme.css": ".badge { color: red }",
      "server/widget.ts": 'document.title = "widget"',
    })
    try {
      const hamur = await createContext({ rootDir: app.root })
      const script = scriptPolicy(hamur)
      const file = join(app.root, missing === "entry" ? "server/widget.ts" : "app/theme.css")
      if (missing === "denied") script.deny = [{ source: "^theme", flags: "i" }]
      const job = {
        file,
        minify: true,
        specifier: "Theme.css?inline",
        ...script,
        target: "client",
        kind: missing === "entry" ? "script" : "css",
      }
      const result = Bun.spawnSync(
        [
          process.execPath,
          join(import.meta.dir, "sub-build.ts"),
          JSON.stringify({ ...job, ...(missing === "roots" || missing === "deny" ? { [missing]: undefined } : {}) }),
        ],
        { cwd: app.root },
      )
      const output = result.stdout.toString()
      if (missing === "css") expect(JSON.parse(output).text).toContain(".badge")
      else {
        expect(result.exitCode).not.toBe(0)
        expect(output).not.toContain('"text":')
        if (missing === "roots" || missing === "deny")
          expect(JSON.parse(output)).toEqual({ error: "Missing browser build policy" })
        if (missing === "denied") expect(result.stderr.toString()).toContain("HAMUR_E1370")
        if (missing === "entry") expect(output + result.stderr.toString()).toContain("HAMUR_E1371")
      }
    } finally {
      await app.cleanup()
    }
  },
)
