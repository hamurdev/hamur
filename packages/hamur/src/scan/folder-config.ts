import { folderSsr, metaEntries, transpiledScripts, type SsrLiteral } from "./page-meta.ts"
import { readPageFile, ScanError } from "./pages.ts"
import { diagnostic } from "../shared/diagnostics/index.ts"

const BUILD_KEYS = ["path", "alias", "redirect", "parents", "rules", "hydrate", "serverOnly", "dynamicParams"]

/** A `_meta` file exports `meta`, no default, and sets no literal meta key; its `ssr` is kept for the pages below it. */
export async function checkFolderConfig(file: string, shown: string): Promise<SsrLiteral | undefined> {
  const config = await readPageFile(file)
  if (config?.names.includes("default")) throw new ScanError("HAMUR_E1117", diagnostic("HAMUR_E1117", { file: shown }))
  if (!config?.names.includes("meta")) throw new ScanError("HAMUR_E1118", diagnostic("HAMUR_E1118", { file: shown }))
  const entries = transpiledScripts(file, config.source).flatMap(metaEntries)
  const literal = entries.find((entry) => BUILD_KEYS.includes(entry.key))
  if (literal) throw new ScanError("HAMUR_E1119", diagnostic("HAMUR_E1119", { file: shown, key: literal.key }))
  return folderSsr(entries)
}
