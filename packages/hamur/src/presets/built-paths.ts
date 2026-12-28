import { join } from "node:path"
import type { ResolvedConfig } from "../config/types.ts"
import { belowBase } from "./output.ts"

const CLOUDFLARE_PRESETS = new Set(["cloudflare", "cloudflare-pages", "cloudflare-pages-static", "cloudflare-static"])

/** The folder in which a finished build has the files of `app.baseURL`. */
export const builtPublicDir = (
  preset: string,
  { app, outputDir }: Pick<ResolvedConfig, "app" | "outputDir">,
): string =>
  CLOUDFLARE_PRESETS.has(preset) ? belowBase(join(outputDir, "public"), app.baseURL) : join(outputDir, "public")
