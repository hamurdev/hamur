import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { createManifestKeys, saveGreen, type SavedManifests, unchangedFiles } from './test-manifest'

let root: string
const put = (file: string, text: string) => {
  mkdirSync(dirname(resolve(root, file)), { recursive: true })
  writeFileSync(resolve(root, file), text)
}
const FILES = ['a/thing.ts', 'a/other.ts', 'a/thing.test.ts']
const INPUTS = ['a/thing.test.ts', 'a/thing.ts']
const keyOf = (tracked = FILES, shared = 's', inputs = INPUTS) =>
  createManifestKeys(root, tracked)(shared, inputs)

beforeEach(() => {
  root = mkdtempSync(resolve(tmpdir(), 'test-manifest-'))
  for (const file of FILES) put(file, 'export const a = 1')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

test('a file the test did not load leaves the key', () => {
  const before = keyOf()
  expect(before).toHaveProperty('key')
  put('a/other.ts', 'export const a = 2')
  expect(keyOf()).toEqual(before)
})

test('a loaded file, a shared input and a file that would resolve instead change the key', () => {
  const before = keyOf()
  expect(keyOf(FILES, 'other')).not.toEqual(before)
  expect(keyOf([...FILES, 'a/thing/index.ts'])).not.toEqual(before)
  put('a/thing.ts', 'export const a = 2')
  expect(keyOf()).not.toEqual(before)
})

test.each([
  "import { readFileSync } from 'node:fs'",
  "const all = import.meta.glob('./*.ts')",
  'await import(name)',
  "await import(/* './thing' */ name)",
])('%s has no key', (text) => {
  put('a/thing.ts', text)
  expect(keyOf()).toHaveProperty('unkeyed')
})

test('an `import()` named in a comment keeps the key', () => {
  put('a/thing.ts', '/** `load` is an `import()`. */')
  expect(keyOf()).toHaveProperty('key')
  put('a/thing.ts', "await import(\n  // a comment\n  './other'\n)")
  expect(keyOf()).toHaveProperty('key')
})

test('a deleted input and an empty manifest have no key', () => {
  rmSync(resolve(root, 'a/thing.ts'))
  expect(keyOf()).toHaveProperty('unkeyed')
  expect(keyOf(FILES, 's', [])).toHaveProperty('unkeyed')
})

const TEST = 'a/thing.test.ts'
const save = (saved?: SavedManifests, failed: string[] = []) =>
  saveGreen(
    createManifestKeys(root, FILES),
    () => 'c',
    saved,
    { config: ['vitest.config.mts'], files: { [TEST]: INPUTS } },
    { [TEST]: { passed: 1, failed: 0, skipped: 0 } },
    new Set(failed),
  )
const unchanged = (saved: SavedManifests, config = 'c') =>
  unchangedFiles(createManifestKeys(root, FILES), () => config, saved)

test('a green result is unchanged until an input or the config changes', () => {
  const saved = save()
  expect(unchanged(saved)).toEqual([TEST])
  expect(unchanged(saved, 'changed')).toEqual([])
  put('a/thing.ts', 'export const a = 2')
  expect(unchanged(saved)).toEqual([])
})

test('a failed result is not saved and drops the one before it', () => {
  expect(save(undefined, [TEST]).files).toEqual({})
  expect(save(save(), [TEST]).files).toEqual({})
})

test('a file that did not run keeps its result', () => {
  const saved = save()
  saved.files['a/other.test.ts'] = saved.files[TEST]
  expect(Object.keys(save(saved).files).toSorted()).toEqual(['a/other.test.ts', TEST])
})
