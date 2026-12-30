import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { createManifestKeys, shadow, type SavedManifests } from './test-manifest'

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

const runShadow = (saved: SavedManifests | undefined, failed: string[] = [], config = 'c') =>
  shadow(
    createManifestKeys(root, FILES),
    () => config,
    saved,
    { config: ['vitest.config.mts'], files: { 'a/thing.test.ts': INPUTS } },
    new Set(failed),
  )

test('the shadow run names the unchanged results, and the ones that failed all the same', () => {
  const first = runShadow(undefined)
  expect(first.report).toEqual({ same: [], missed: [], total: 1 })
  expect(runShadow(first.next).report.same).toEqual(['a/thing.test.ts'])
  expect(runShadow(first.next, ['a/thing.test.ts']).report.missed).toEqual(['a/thing.test.ts'])
  expect(runShadow(first.next, [], 'changed').report.same).toEqual([])
  put('a/thing.ts', 'export const a = 2')
  expect(runShadow(first.next).report.same).toEqual([])
})

test('a failed result is not saved', () => {
  expect(runShadow(undefined, ['a/thing.test.ts']).next.files).toEqual({})
})
