import { Database as SQLite } from "bun:sqlite"
import { afterAll, beforeAll, expect, test } from "bun:test"
import { readdir } from "node:fs/promises"
import { join } from "node:path"
import { sqlFragment, type SqlFragment } from "../../../hamur/src/server/sql-fragment.ts"
import type { Database } from "../../../db/src/types.ts"
import { MIGRATIONS_DIR } from "../build/migrations.ts"
import { sweepDue } from "./publish.ts"

const raw = new SQLite(":memory:")
let plans: string[] = []

const db = {
  dialect: "sqlite",
  sql: async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const fragment = values[0] as Partial<SqlFragment> | undefined
    const query = fragment?.[sqlFragment]
      ? fragment[sqlFragment]("sqlite", 1)
      : { text: strings.join("?"), values: values }
    const bound = query.values.map((value) => (value instanceof Date ? value.toISOString() : (value as string)))
    const plan = raw.prepare<{ detail: string }, string[]>(`EXPLAIN QUERY PLAN ${query.text}`).all(...bound)
    plans.push(plan.map(({ detail }) => detail).join("\n"))
    return raw.prepare(query.text).all(...bound)
  },
} as unknown as Database

beforeAll(async () => {
  const dir = join(MIGRATIONS_DIR, "sqlite")
  for (const file of (await readdir(dir)).sort()) raw.run(await Bun.file(join(dir, file)).text())
})

afterAll(() => raw.close())

test.each([false, true])(
  "SQLite finds what cms:due owes by an index, without reading every entry (analyzed: %p)",
  async (analyzed) => {
    if (analyzed) raw.run("ANALYZE")
    plans = []
    await sweepDue(db, { since: { at: new Date(0) }, log: { error: () => {}, warn: () => {} } as never })
    const read = plans.join("\n")
    for (const name of ["ending", "unannounced"]) expect(read).toContain(`INDEX cms_entries_${name}`)
    expect(read).not.toMatch(/SCAN cms_entries(?! USING)/)
  },
)
