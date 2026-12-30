/**
 * The key of one test file's result: the contents of the files it loaded in its last run (recorded by
 * `test-manifest-reporter.mts`), and the files a resolver would now pick instead of one of them.
 * A file that reads anything the module graph does not show has no key, so it always runs.
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

const UNSEEN_INPUT =
  /import\.meta\.glob|['"](?:node:)?(?:fs|fs\/promises|child_process|worker_threads)['"]|\bBun\.(?:file|spawn|Glob)|\bcreateRequire\b|\bimport\((?!(?:\s|\/\/[^\n]*\n|\/\*(?:[^*]|\*(?!\/))*\*\/)*['")])/

export interface TestManifests {
  /** The files the projects' Vitest configs loaded, inputs of every test. */
  config: string[]
  files: Record<string, string[]>
}

/** What a process leaves for the next one: per test file, what its last green result came from. */
export interface SavedManifests {
  config: string[]
  files: Record<string, { key: string; inputs: string[]; counts: TestCounts }>
}

export interface TestCounts {
  passed: number
  failed: number
  skipped: number
}

export type ManifestKey = { key: string } | { unkeyed: string }

/** The path without `index` and its extensions: what an import of it may be written as. */
export const stemOf = (file: string) => {
  const base = file.slice(dirname(file).length + 1)
  const stem = base.replace(/\..*$/, '')
  return stem === 'index' ? dirname(file) : `${dirname(file)}/${stem}`
}

/** Every tracked file by its stem, so that a new `thing/index.ts` changes the key of who loads `thing.ts`. */
export function stemIndex(tracked: string[]) {
  const stems = new Map<string, string[]>()
  for (const file of tracked) {
    const stem = stemOf(file)
    const same = stems.get(stem)
    if (same) same.push(file)
    else stems.set(stem, [file])
  }
  return stems
}

export function createManifestKeys(root: string, tracked: string[]) {
  const stems = stemIndex(tracked)
  const files = new Map<string, { hash: string; unseen: boolean } | undefined>()
  const read = (file: string) => {
    if (!files.has(file)) {
      const full = resolve(root, file)
      const text = existsSync(full) ? readFileSync(full) : undefined
      files.set(
        file,
        text && {
          hash: createHash('sha256').update(text).digest('hex'),
          unseen: UNSEEN_INPUT.test(text.toString('utf8')),
        },
      )
    }
    return files.get(file)
  }
  return (shared: string, inputs: string[]): ManifestKey => {
    if (!inputs.length) return { unkeyed: 'no recorded inputs' }
    const hasher = createHash('sha256').update(shared)
    for (const file of inputs) {
      const content = read(file)
      if (!content) return { unkeyed: `${file} is gone` }
      if (content.unseen) return { unkeyed: `${file} reads what the module graph does not show` }
      hasher.update(`\0${file}\0${content.hash}\0${(stems.get(stemOf(file)) ?? []).join('\0')}`)
    }
    return { key: hasher.digest('hex') }
  }
}

type KeyOf = (shared: string, inputs: string[]) => ManifestKey

/** The files of `saved` whose key is still the one of their last green result. */
export function unchangedFiles(
  keyOf: KeyOf,
  sharedOf: (config: string[]) => string,
  saved: SavedManifests | undefined,
): string[] {
  if (!saved) return []
  const shared = sharedOf(saved.config)
  return Object.entries(saved.files).flatMap(([file, last]) => {
    const key = keyOf(shared, last.inputs)
    return 'key' in key && key.key === last.key ? [file] : []
  })
}

/** `saved` with this run's green results; a file that failed, or has no key now, loses its entry. */
export function saveGreen(
  keyOf: KeyOf,
  sharedOf: (config: string[]) => string,
  saved: SavedManifests | undefined,
  now: TestManifests,
  counts: Record<string, TestCounts>,
  failed: Set<string>,
): SavedManifests {
  const shared = sharedOf(now.config)
  const files = { ...saved?.files }
  for (const file of Object.keys(counts)) {
    delete files[file]
    const inputs = now.files[file]
    if (!inputs || failed.has(file) || counts[file].failed) continue
    const key = keyOf(shared, inputs)
    if ('key' in key) files[file] = { key: key.key, inputs, counts: counts[file] }
  }
  return { config: now.config, files }
}
