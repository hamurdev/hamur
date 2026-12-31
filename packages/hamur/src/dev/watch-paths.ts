import { basename, relative, sep } from "node:path"

export const IGNORED = new Set(["node_modules", ".hamur", ".output", ".git", ".data"])
const TEMP_NAME = /^(\..*|sed[A-Za-z0-9]{6})$/
const TEMP_SUFFIX = /(~|\.swp|\.swx|\.tmp)$/
const DOTENV = /^\.env(\..+)?$|^\.hamurignore$/

export function isIgnored(relative: string): boolean {
  const name = basename(relative)
  return (
    relative.split(/[\\/]/).some((segment) => IGNORED.has(segment)) ||
    TEMP_SUFFIX.test(name) ||
    (TEMP_NAME.test(name) && !DOTENV.test(name))
  )
}

export function isInside(file: string, dir: string): boolean {
  return file === dir || file.startsWith(dir.endsWith(sep) ? dir : dir + sep)
}

export function isWatchedBy(path: string, dir: string): boolean {
  return isInside(path, dir) && !isIgnored(relative(dir, path))
}

/** Whether a watch of `dirs` reports `path`: it is below one of them and no ignored folder hides it there. */
export function isWatched(path: string, dirs: Iterable<string>): boolean {
  return [...dirs].some((dir) => isWatchedBy(path, dir))
}
