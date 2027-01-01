import { chmodSync, constants, lstatSync, mkdirSync, readdirSync, realpathSync } from "node:fs"
import { chmod, copyFile, cp, lstat } from "node:fs/promises"
import { join } from "node:path"
import { mapLimited } from "../shared/map-limited.ts"

interface Entry {
  source: string
  to: string
  /** The path `source` resolves to as long as no part of it below the copied folder is a link. */
  real: string
}

/**
 * `cp(folder, target)` over the entries that pass `named` and `linked`, for a `target` that exists. Real files in real folders are
 * copied in parallel and never ask `linked`, which is about where a link leads. `cp` itself copies or refuses everything else: a
 * link, a file the target already has, and whatever fails here.
 */
export async function copyFolder(
  folder: string,
  target: string,
  named: (source: string) => Promise<boolean>,
  linked: (source: string) => boolean,
): Promise<void> {
  const files: Entry[] = []
  const made: { to: string; mode: number }[] = []
  const copyAny = ({ source, to }: Entry) =>
    cp(source, to, { recursive: true, filter: async (path) => (await named(path)) && linked(path) })

  function list({ source, real }: Entry) {
    try {
      const info = lstatSync(source)
      if (!info.isDirectory() || realpathSync(source) !== real) return undefined
      return { mode: info.mode, entries: readdirSync(source, { withFileTypes: true }) }
    } catch {
      return undefined
    }
  }

  async function walk(dir: Entry): Promise<void> {
    const listed = list(dir)
    if (!listed) return copyAny(dir)
    try {
      // Writable for the copy; the source's exact mode follows at the end.
      mkdirSync(dir.to, { mode: listed.mode | 0o700 })
      made.push({ to: dir.to, mode: listed.mode })
    } catch {
      if (!lstatSync(dir.to, { throwIfNoEntry: false })?.isDirectory()) return copyAny(dir)
    }
    for (const entry of listed.entries) {
      const child = {
        source: join(dir.source, entry.name),
        to: join(dir.to, entry.name),
        real: join(dir.real, entry.name),
      }
      if (!entry.isFile() && !entry.isDirectory()) await copyAny(child)
      else if (!(await named(child.source))) continue
      else if (entry.isFile()) files.push(child)
      else await walk(child)
    }
  }

  async function copy(file: Entry): Promise<void> {
    try {
      const info = await lstat(file.source)
      // Checked right before the copy: the file or a folder above it can have become a link since the walk.
      if (info.isFile() && realpathSync(file.source) === file.real) {
        await copyFile(file.source, file.to, constants.COPYFILE_EXCL)
        await chmod(file.to, info.mode)
        return
      }
    } catch {}
    await copyAny(file)
  }

  linked(folder)
  try {
    await walk({ source: folder, to: target, real: realpathSync(folder) })
    await mapLimited(files, copy)
  } finally {
    // Last, since a folder can be read-only, and after a failure too, as what was copied stays in the output.
    for (const { to, mode } of made.toReversed()) chmodSync(to, mode)
  }
}
