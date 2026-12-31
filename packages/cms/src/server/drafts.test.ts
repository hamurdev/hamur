import { Database as SQLite } from "bun:sqlite"
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { readdir } from "node:fs/promises"
import { join } from "node:path"
import { useCmsPolicies } from "../../../../tests/utils/cms-policies.ts"
import { setAuthz } from "../../../hamur/src/server/authz/define.ts"
import { createEvent } from "../../../hamur/src/server/event.ts"
import { sqlFragment, type SqlFragment } from "../../../hamur/src/server/sql-fragment.ts"
import type { Database } from "../../../db/src/types.ts"
import { MIGRATIONS_DIR } from "../build/migrations.ts"
import { allowsEach } from "./admin/access.ts"
import { dashboard, listEntries, listTrash } from "./admin/entries.ts"
import { draftsReader } from "./drafts.ts"
import { statement } from "./sql.ts"

const raw = new SQLite(":memory:")

const bound = (fragment: SqlFragment) => {
  const { text, values } = fragment[sqlFragment]("sqlite", 1)
  return { text, values: values.map((value) => (value instanceof Date ? value.toISOString() : (value as string))) }
}

let plans: string[] = []

const db = {
  dialect: "sqlite",
  sql: async (_: TemplateStringsArray, fragment: SqlFragment) => {
    const { text, values } = bound(fragment)
    const plan = raw.prepare<{ detail: string }, string[]>(`EXPLAIN QUERY PLAN ${text}`).all(...values)
    plans.push(plan.map(({ detail }) => detail).join("\n"))
    return raw.prepare(text).all(...values)
  },
  first: async (strings: TemplateStringsArray, ...values: string[]) =>
    raw.prepare(strings.join("?")).get(...values) ?? undefined,
} as unknown as Database

const STATUSES = ["draft", "scheduled", "published", "archived"]
const COLLECTIONS = ["posts", "pages", "notes"]
const ENTRIES = Array.from({ length: 240 }, (_, n) => ({
  id: `e${Math.floor(n / 3)}`,
  collection: COLLECTIONS[n % 3]!,
  status: STATUSES[(n % 7) % 4]!,
  author: [null, "u1", "u2"][(n % 5) % 3]!,
  trashed: n % 11 === 0,
  review: n % 13 === 0 ? "requested" : null,
}))

const time = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 1000).toISOString()

beforeAll(async () => {
  const dir = join(MIGRATIONS_DIR, "sqlite")
  for (const file of (await readdir(dir)).sort()) raw.run(await Bun.file(join(dir, file)).text())
  raw.run("insert into cms_memberships (tenant_id, user_id, role, created_at) values ('a', 'u1', 'editor', ?)", [
    time(0),
  ])
  const insert = raw.prepare(
    "insert into cms_entries (tenant_id, id, collection, path, status, data, author, published_at, trashed_at, review, created_at, updated_at) values ('a', ?, ?, ?, ?, '{}', ?, ?, ?, ?, ?, ?)",
  )
  for (const [n, entry] of ENTRIES.entries())
    insert.run(
      entry.id,
      entry.collection,
      `/${n}`,
      entry.status,
      entry.author,
      entry.status === "draft" ? null : time(n),
      entry.trashed ? time(n) : null,
      entry.review,
      time(0),
      time(n),
    )
})

afterAll(() => {
  setAuthz(undefined)
  raw.close()
})

const forbid = (when: string) =>
  `forbid (principal is Cms::User, action == Cms::Action::"readDrafts", resource is Cms::Entry) when { ${when} };`

async function readerOf(files?: Record<string, string>) {
  const event = createEvent(new Request("http://a.test/"))
  await useCmsPolicies({ database: () => db, user: async () => "u1", tenant: () => "a" }, files)
  return { event, readable: await draftsReader(event, "a") }
}

const keys = (rows: ReadonlyArray<{ collection: string; id: string }>) =>
  rows.map(({ collection, id }) => `${collection}/${id}`)

async function views(readable: Awaited<ReturnType<typeof draftsReader>>) {
  const list = async (sort: "updated" | "published") => {
    const found: string[] = []
    let cursor: string | undefined
    do {
      const page = await listEntries(db, "a", "posts", { sort, ...(cursor ? { cursor } : {}) }, readable(["posts"]))
      found.push(...keys(page.items))
      cursor = page.nextCursor ?? undefined
    } while (cursor)
    return found
  }
  const trash: string[] = []
  let cursor = ""
  do {
    const page = await listTrash(db, "a", ["posts", "pages"], cursor, readable, async (entries) =>
      entries.map(() => ({ restore: true, delete: true })),
    )
    trash.push(...keys(page.items))
    cursor = page.nextCursor ?? ""
  } while (cursor)
  const { recent, scheduled, review } = await dashboard(db, "a", ["posts", "pages"], readable)
  return {
    updated: await list("updated"),
    published: await list("published"),
    trash,
    recent: keys(recent),
    scheduled: keys(scheduled),
    review: keys(review),
  }
}

describe.each([
  { name: "the shipped policies", rules: "" },
  {
    name: "a forbid by author and status",
    rules: forbid('resource.status == "draft" && !(resource has author && resource.author == principal)'),
  },
  { name: "a forbid by collection", rules: forbid('resource.collection == "pages"') },
  {
    name: "a forbid by the entry's id in its collection",
    rules: forbid('[Cms::Entry::"posts/e1", Cms::Entry::"pages/e2", Cms::Entry::"posts/e79"].contains(resource)'),
  },
])("with $name", ({ rules }) => {
  test("the lists, the trash and the dashboard hold every row that opening it allows, and no other", async () => {
    const { event, readable } = await readerOf(rules ? { "closed.cedar": rules } : undefined)
    const allowed = await allowsEach(event, "a", "Cms::readDrafts", ENTRIES)
    const open = ENTRIES.map((entry, n) => ({ ...entry, n })).filter((_, n) => allowed[n])
    const newest = (rows: typeof open) => keys(rows.toSorted((a, b) => b.n - a.n))
    const live = open.filter(({ trashed }) => !trashed)
    const posts = live.filter(({ collection }) => collection === "posts")
    const shown = live.filter(({ collection }) => collection !== "notes")
    const found = await views(readable)
    expect(found.updated).toEqual(newest(posts))
    expect(found.published.toSorted()).toEqual(keys(posts).toSorted())
    expect(found.trash).toEqual(newest(open.filter(({ trashed, collection }) => trashed && collection !== "notes")))
    expect(found.recent).toEqual(newest(shown).slice(0, 10))
    expect(found.scheduled).toEqual(
      newest(shown.filter(({ status }) => status === "scheduled"))
        .toReversed()
        .slice(0, 10),
    )
    expect(found.review).toEqual(newest(shown.filter(({ review }) => review)).slice(0, 10))
  })
})

test("the condition asks about the rows of the statement it is written in, a subquery's own among them", async () => {
  const { readable } = await readerOf({ "closed.cedar": forbid('resource.collection == "pages"') })
  const rows = await db.sql<{ found: number }>`${statement(
    (_bind, _dialect, splice) =>
      `SELECT count(*) AS found FROM cms_entries WHERE collection = 'pages' AND EXISTS (SELECT 1 FROM cms_entries t WHERE ${splice(readable(["posts", "pages"]))} AND t.id = cms_entries.id AND t.collection = 'posts')`,
  )}`
  expect(rows).toEqual([{ found: 80 }])
})

test.each([false, true])(
  "SQLite reads a page of a list and of the dashboard in the order of an index (analyzed: %p)",
  async (analyzed) => {
    const { readable } = await readerOf()
    if (analyzed) raw.run("ANALYZE")
    const read = async (run: () => Promise<unknown>) => {
      plans = []
      await run()
      return plans.join("\n")
    }
    const list = (sort: "updated" | "published") => () => listEntries(db, "a", "posts", { sort }, readable(["posts"]))
    const updated = await read(list("updated"))
    const published = await read(list("published"))
    const home = await read(() => dashboard(db, "a", ["posts", "pages"], readable))
    expect(updated).toContain("USING INDEX cms_entries_updated")
    expect(published).toContain("USING INDEX cms_entries_published")
    for (const name of ["recent", "scheduled", "review"]) expect(home).toContain(`USING INDEX cms_entries_${name} `)
    for (const plan of [updated, published, home]) expect(plan).not.toMatch(/TEMP B-TREE|LIST SUBQUERY/)
  },
)
