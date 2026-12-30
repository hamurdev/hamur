import type { VirtualModuleSpec } from "../vfs.ts"
import { EMBEDDED_KEY } from "../../presets/embedded-key.ts"
import { join } from "node:path"
import { getPreset, isBuiltIn, type Preset } from "../../presets/index.ts"
import { HAMUR_E2424 } from "../../shared/diagnostics/server/HAMUR_E2424.ts"
import { replaceLinks } from "../../presets/access-rules.ts"
import { scanPublicFiles } from "../client-paths.ts"

const q = JSON.stringify

function assetSource(preset: Preset) {
  if (preset.serveStatic || preset.prerender) return "disk"
  if (!isBuiltIn(preset.name) || preset.serverTarget !== "node") return
  if (preset.runtime !== "vercel" && preset.runtime !== "netlify") return "copy"
}

function assetReader(preset: Preset, base: string): string {
  const source = assetSource(preset)
  if (!source) return ""
  const bun = preset.name === "bun" || preset.name === "bun-compile"
  const folder = source === "copy" ? 'import.meta.prerender ? "../public/" : "public.files/"' : '"../public/"'
  return `import { setAssetReader } from ${q(join(import.meta.dir, "../../server/assets.ts"))};
    import { fileURLToPath } from "node:url";
    ${
      bun
        ? ""
        : `import { readFile } from "node:fs/promises";
    import { contentType } from ${q(join(import.meta.dir, "../../shared/static.ts"))};`
    }
    ${preset.name === "bun-compile" ? `const embedded = globalThis[Symbol.for(${q(EMBEDDED_KEY)})];` : ""}
    const server = new URL(import.meta.url.includes("/chunks/") ? "../" : "./", import.meta.url);
    const publicDir = fileURLToPath(new URL(${folder}, server));
    setAssetReader({ baseURL: ${q(base)}, async read(path) {
      ${preset.name === "bun-compile" ? "if (embedded) return Object.hasOwn(embedded.files, path) ? new Response(Bun.file(embedded.files[path][0])) : undefined;" : ""}
      ${
        bun
          ? `const body = Bun.file(publicDir + path);
      return (await body.exists()) ? new Response(body) : undefined;`
          : `try {
        return new Response(await readFile(publicDir + path), { headers: { "content-type": contentType(path) } });
      } catch (error) {
        if (!["ENOENT", "EISDIR", "ENOTDIR"].includes(error.code)) throw error;
      }`
      }
    } });`
}

/** Only a bundle that kept readAsset needs a private copy. Its diagnostic survives minification and a build cache restore. */
export async function copyPublicAssets(preset: Preset, output: string) {
  if (assetSource(preset) !== "copy") return
  const server = join(output, "server")
  for await (const name of new Bun.Glob("**/*.{js,mjs,cjs}").scan(server)) {
    if (name.startsWith("node_modules/") || !(await Bun.file(join(server, name)).text()).includes(HAMUR_E2424.message))
      continue
    const dir = join(output, "public")
    await replaceLinks(dir)
    for (const path of await scanPublicFiles(dir))
      await Bun.write(join(server, "public.files", path), Bun.file(join(dir, path)))
    return
  }
}

export default {
  id: "#hamur/asset-reader",
  source:
    ({ options }) =>
    () =>
      assetReader(getPreset(options.preset), options.app.baseURL),
} satisfies VirtualModuleSpec
