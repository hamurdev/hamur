import { extname, resolve } from "node:path"
import { importsPlugin } from "./imports.ts"
import { preprocessorGuard } from "./assets.ts"
import { loadStylePlugins } from "./context.ts"
import { cssDirStep, restoreCssDir } from "./css-dir.ts"
import { CSS_TARGET } from "./css-targets.ts"
import { checkBrowserFile } from "./import-guard.ts"
import type { SubBuildJob } from "./query.ts"
import { pageScriptGuard, scriptDeny } from "./page-script.ts"
import { metafilePath, realPath } from "./paths.ts"
import { withChain } from "./transform-chain.ts"

// Crossing the process boundary loses the parent's checked paths.
const job = JSON.parse(process.argv[2]!) as Omit<SubBuildJob, "file" | "entry"> & { file: string; entry?: string }
if (
  !job.roots ||
  !Array.isArray(job.deny) ||
  !job.specifier ||
  !["client", "server"].includes(job.target) ||
  !["script", "css"].includes(job.kind)
) {
  console.log(JSON.stringify({ error: "Missing browser build policy" }))
  process.exit(1)
}
const { roots, minify, target } = job
const { rootDir } = roots
const hamur = { options: { ...roots, buildDir: job.buildDir } }
const file = checkBrowserFile(hamur, job.file, { target, form: job.specifier, deny: scriptDeny(job) })
const script =
  job.kind === "script"
    ? { ...job, entry: job.entry === undefined ? undefined : checkBrowserFile(hamur, job.entry) }
    : undefined
const preprocessed = !script && extname(file).toLowerCase() !== ".css"
const guard = script ? pageScriptGuard(script) : undefined
const result =
  script && guard
    ? await Bun.build({
        ...script.build,
        entrypoints: [script.entry ?? file],
        plugins: [guard.plugin, importsPlugin(rootDir)],
        target: "browser",
        format: "esm",
        splitting: false,
        minify,
        metafile: true,
        throw: false,
      })
    : await Bun.build({
        entrypoints: [file],
        plugins: withChain(
          [cssDirStep],
          [...(preprocessed ? await loadStylePlugins(rootDir) : []), importsPlugin(rootDir), preprocessorGuard()],
          { target: "client", dev: false, rootDir },
        ),
        minify: true,
        cssTarget: CSS_TARGET,
        metafile: true,
        throw: false,
      })
const entry = result.outputs.find((output) => output.path.endsWith(script ? ".js" : ".css"))
const errors = result.logs.filter((log) => log.level === "error").map((log) => log.message)
const wrapper = script?.entry && realPath(script.entry)
const inputs = Object.keys(result.metafile?.inputs ?? {})
  .map((input) => (script ? metafilePath(input) : resolve(input)))
  .filter((input) => wrapper === undefined || realPath(input) !== wrapper)
if (guard && result.metafile) guard.inspect(result.metafile)
const refused = guard?.refused() ?? []
const map = script?.entry && result.outputs.find((output) => output.path.endsWith(".js.map"))
console.log(
  JSON.stringify(
    refused.length
      ? { refused, inputs }
      : result.success && entry
        ? {
            text: script ? await entry.text() : restoreCssDir(await entry.text()),
            ...(map ? { map: await map.text() } : {}),
            inputs,
            css: script
              ? undefined
              : Object.entries(result.metafile?.inputs ?? {}).flatMap(([importer, { imports }]) =>
                  imports
                    .filter((item) => !item.external)
                    .map(({ path, kind }) => ({
                      importer: resolve(importer),
                      file: resolve(path),
                      form: kind === "import-rule" ? "@import" : "url()",
                    })),
                ),
          }
        : { error: errors.join("\n") || "the build wrote no output" },
  ),
)
