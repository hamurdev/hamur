import { realpathSync } from "node:fs"
import { posix, win32 } from "node:path"
import { slashPath } from "./slash-path.ts"

const WINDOWS = /^[A-Za-z]:[\\/]/
const NODE_MODULES = /[\\/]node_modules[\\/]/

/** The module's path relative to `rootDir` when it is an app source (not under `node_modules` or the build dir). */
export function appModuleId(rootDir: string, buildDir: string): (path: string) => string | undefined {
  const at = WINDOWS.test(rootDir) ? win32 : posix
  let real = rootDir
  try {
    real = realpathSync(rootDir)
  } catch {}
  const roots = [...new Set([rootDir, real])]
  const build = slashPath(at.relative(rootDir, buildDir))
  const inBuild = (id: string) =>
    build !== "" && !build.startsWith("..") && (id === build || id.startsWith(`${build}/`))
  return (path) => {
    if (NODE_MODULES.test(path)) return undefined
    for (const root of roots) {
      const id = slashPath(at.relative(root, path))
      if (!id.startsWith("..") && !at.isAbsolute(id)) return inBuild(id) ? undefined : id
    }
    return undefined
  }
}
