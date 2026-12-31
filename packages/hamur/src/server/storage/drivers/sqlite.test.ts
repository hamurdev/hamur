import { Database } from "bun:sqlite"
import { afterEach, expect, spyOn, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { underPrefix } from "../keys.ts"
import { sqliteDriver } from "./sqlite.ts"

const cleanups: Array<() => unknown> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function fresh(encoding?: string) {
  const dir = await mkdtemp(join(tmpdir(), "hamur-sqlite-"))
  cleanups.push(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, "storage.sqlite")
  if (encoding) {
    const db = new Database(path, { create: true })
    db.run(`PRAGMA encoding = '${encoding}'`)
    db.run("CREATE TABLE made (x)")
    db.close()
  }
  const driver = sqliteDriver({ path })
  cleanups.push(() => driver.dispose())
  return { driver, path }
}

const KEYS = [
  ...["a", "a:", "a:b", "a:b:c", "a::", "ab", "a;", "a;b", "a.b", "a b", "a9", "A", "A:b", ":", ":x", ";"],
  ...["a%", "a%:1", "a_", "a_:1", "a*", "a*:1", "a?:1", "a[:1", "a!:1", "a'", "a':1"],
  ...["ç", "ç:ı", "ç;", "😀", "😀:x", "😀x", "a:😀", "a:\u{10ffff}x", "a\u{10ffff}", "a\uE000:1", "a为", "a:为"],
]
const PREFIXES = [
  "",
  "a",
  "a:",
  "a:b",
  "a::",
  "a;",
  "A",
  ":",
  "a%",
  "a_",
  "a*",
  "a?",
  "a[",
  "a'",
  "ç",
  "😀",
  "a:😀",
  "a为",
  "zz",
]
const byBytes = (a: string, b: string) => Buffer.compare(Buffer.from(a), Buffer.from(b))

test.each(PREFIXES)("getKeys and clear take exactly the keys equal to or below %p", async (prefix) => {
  const { driver } = await fresh()
  for (const key of KEYS) await driver.setItem(key, new Uint8Array(1))
  expect(await driver.getKeys(prefix)).toEqual(KEYS.filter((key) => underPrefix(key, prefix)).sort(byBytes))
  await driver.clear(prefix)
  expect((await driver.getKeys("")).sort()).toEqual(KEYS.filter((key) => !underPrefix(key, prefix)).sort())
})

test('a UTF-16le database, which orders by bytes, keeps a sibling whose first byte is that of ":"', async () => {
  const { driver } = await fresh("UTF-16le")
  for (const key of ["a", "a:1", "a为", "a:为"]) await driver.setItem(key, new Uint8Array(1))
  expect((await driver.getKeys("a")).sort()).toEqual(["a", "a:1", "a:为"])
  expect((await driver.getKeys("a:")).sort()).toEqual(["a:1", "a:为"])
  await driver.clear("a:")
  await driver.clear("a")
  expect(await driver.getKeys("")).toEqual(["a为"])
})

test("getKeys and clear of a prefix search the primary key, without a scan or a sort", async () => {
  const { driver, path } = await fresh()
  await driver.setItem("a:1", new Uint8Array(1))
  const query = spyOn(Database.prototype, "query")
  cleanups.push(() => query.mockRestore())
  for (const prefix of ["a", "a:"]) {
    await driver.getKeys(prefix)
    await driver.clear(prefix)
  }
  const statements = query.mock.calls.map(([sql]) => sql).filter((sql) => /^(SELECT key|DELETE)/.test(sql))
  query.mockRestore()
  expect(statements.length).toBeGreaterThan(0)
  const raw = new Database(path)
  cleanups.push(() => raw.close())
  for (const sql of statements) {
    const plan = raw.query<{ detail: string }, []>(`EXPLAIN QUERY PLAN ${sql}`).all()
    const steps = plan.map((row) => row.detail).join("; ")
    expect(steps).toContain("SEARCH")
    expect(steps).not.toMatch(/SCAN|TEMP B-TREE/)
  }
})

test("a clear that fails part way leaves every key", async () => {
  const { driver, path } = await fresh()
  for (const key of ["a", "a:1"]) await driver.setItem(key, new Uint8Array(1))
  const raw = new Database(path)
  raw.run("CREATE TRIGGER fail BEFORE DELETE ON storage WHEN old.key = 'a:1' BEGIN SELECT RAISE(ABORT, 'dropped'); END")
  raw.close()
  await expect(driver.clear("a")).rejects.toThrow("dropped")
  expect(await driver.getKeys("a")).toEqual(["a", "a:1"])
})
