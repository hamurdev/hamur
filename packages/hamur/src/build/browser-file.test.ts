import { expect, test } from "bun:test"
import { symlink, unlink } from "node:fs/promises"
import { join } from "node:path"
import { createApp } from "../../../../tests/utils/app.ts"
import { createContext } from "./context.ts"
import type { HamurContext } from "./context.ts"
import { buildAssetUrl, svgModules } from "./assets.ts"
import { browserFile, checkBrowserFile } from "./import-guard.ts"
import { pageScriptJob } from "./page-script.ts"
import type { SubBuildJob } from "./query.ts"
import { runWorkerBuild, workerBuildConfig } from "./workers.ts"
import { serviceWorkerConfig } from "./service-worker.ts"
import type { ServiceWorkerManifest } from "./service-worker-types.ts"
import { copyBrowserFile } from "../kit/assets.ts"
import type { DevAssets } from "../dev/assets.ts"

export function unchecked(
  hamur: HamurContext,
  dev: DevAssets,
  path: string,
  config: Bun.BuildConfig,
  manifest: ServiceWorkerManifest,
) {
  // @ts-expect-error Only the checked path can be opened.
  browserFile(path)
  // @ts-expect-error Public folders and module assets copy checked files.
  copyBrowserFile(path, "public/file")
  // @ts-expect-error The client writer needs a checked file.
  buildAssetUrl(hamur)(path)
  // @ts-expect-error CSS asset URLs use the checked path.
  dev.url(path, "bg.png", { importer: "theme.css" })
  // @ts-expect-error The SVG compiler reads a checked file.
  svgModules(hamur)(path)
  // @ts-expect-error Dev records checked files.
  dev.url(path)
  // @ts-expect-error A page script wrapper must import a checked file.
  pageScriptJob(hamur, path)
  // @ts-expect-error The child build cannot start from an unchecked entry.
  const entry: SubBuildJob["file"] = path
  // @ts-expect-error Worker bundles need a checked entry.
  workerBuildConfig(hamur, path, config, false)
  // @ts-expect-error A service worker needs a checked entry too.
  serviceWorkerConfig(hamur, path, config, false, manifest)
  // @ts-expect-error A plain Bun config can contain unchecked paths.
  runWorkerBuild(hamur, { ...config, entrypoints: [path] })
  return entry
}

test("replacing a link leaves a checked path pointing at the original file", async () => {
  const app = await createApp({
    "app/pages/index.ts": 'export default () => ""',
    "app/label.txt": "first",
    "server/label.txt": "other",
  })
  try {
    const hamur = await createContext({ rootDir: app.root })
    const link = join(app.root, "app/link.txt")
    await symlink("label.txt", link)
    const file = checkBrowserFile(hamur, link)
    await unlink(link)
    expect(() => checkBrowserFile(hamur, link)).toThrow()
    await symlink("../server/label.txt", link)
    expect(await browserFile(file).text()).toBe("first")
    expect(() => checkBrowserFile(hamur, link)).toThrow("HAMUR_E1371")
  } finally {
    await app.cleanup()
  }
})
