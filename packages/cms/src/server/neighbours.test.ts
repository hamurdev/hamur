import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test"
import { readdir } from "node:fs/promises"
import { join } from "node:path"
import { createEvent } from "../../../hamur/src/server/event.ts"
import { createFileAccess, setFileAccess } from "../../../hamur/src/server/file-access.ts"
import openBunSqlite from "../../../db/src/connectors/bun-sqlite.ts"
import { createDatabase } from "../../../db/src/runtime/database.ts"
import { surroundingsOf, type SurroundingsOptions } from "../../../content/src/runtime/navigation.ts"
import { answerQuery, createQuery, queryStore } from "../../../content/src/runtime/query.ts"
import { createClientQuery } from "../../../content/src/runtime/client.ts"
import { setDbStore } from "../../../content/src/runtime/server-store.ts"
import { createStore, type StoredCollection } from "../../../content/src/runtime/store.ts"
import { accessFor } from "../../../content/src/server/access.ts"
import type { HamurEvent } from "hamur/server"
import { MIGRATIONS_DIR } from "../build/migrations.ts"
import { createEntryStore } from "./entries.ts"

const PAGES = 300
const COLLECTIONS: Record<string, StoredCollection> = {
  posts: { type: "page", expose: true, store: "db" },
  dated: { type: "page", expose: true, store: "db", order: ["n", "DESC"] },
}

const db = createDatabase("default", "sqlite", () =>
  openBunSqlite({ name: "default", dialect: "sqlite", path: ":memory:" }),
)
const store = createStore(COLLECTIONS)
const idOf = (index: number) => `p${String(index).padStart(3, "0")}`

let drafts = false
let reads: number[] = []

beforeAll(async () => {
  setFileAccess(undefined)
  const dir = join(MIGRATIONS_DIR, "sqlite")
  for (const file of (await readdir(dir)).sort()) await db.exec(await Bun.file(join(dir, file)).text())
  const insert = (collection: string, id: string, row: { path?: string | null; locale?: string; status?: string }) => {
    const { path = `/${id}`, locale = "", status = "published" } = row
    const data = JSON.stringify({ title: id.toUpperCase(), n: Number(id.slice(1)) })
    return db.run`insert into cms_entries (tenant_id, id, collection, locale, path, status, data, published_at, created_at, updated_at)
      values ('a', ${id}, ${collection}, ${locale}, ${path}, ${status}, ${data}, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`
  }
  for (let index = 0; index < PAGES; index++)
    await insert("posts", idOf(index), {
      ...(index === 11 ? { path: null } : {}),
      ...(index === 21 ? { status: "draft" } : {}),
      ...(index === 31 ? { path: "/p030", locale: "tr" } : {}),
      ...(index >= 100 && index < 200 ? { path: `/closed/${index}` } : {}),
    })
  for (let index = 0; index < 5; index++) await insert("dated", idOf(index), {})
  setDbStore(
    createEntryStore({
      database: () => db,
      request: async (event) => ({ tenant: "a", drafts, now: new Date(), ...(event ? { event } : {}) }),
      app: COLLECTIONS,
      check: async (_tenant, _collection, rows) => {
        reads.push(rows.length)
        return [...rows]
      },
    }),
  )
})

beforeEach(() => {
  drafts = false
  reads = []
})

afterAll(async () => {
  setDbStore(undefined as never)
  setFileAccess(undefined)
  await db.close()
})

const total = () => reads.reduce((sum, length) => sum + length, 0)
const visit = () => createEvent(new Request("http://a.test/"))

const around = async (path: string, options?: SurroundingsOptions<string>, collection = "posts") =>
  (await surroundingsOf(
    () => createQuery((query, near) => queryStore(store, collection, query, visit(), { around: near })),
    path,
    options,
  )) as Array<Record<string, unknown> | null>

/** The same from a browser, over the endpoint. */
const asked = async (path: string, options?: SurroundingsOptions<string>, event: HamurEvent = visit()) =>
  (await surroundingsOf(
    () =>
      createClientQuery({ mode: "api", collections: COLLECTIONS as never }, async (body) =>
        JSON.parse(JSON.stringify(await answerQuery(store, JSON.parse(JSON.stringify(body)), accessFor(event), event))),
      )("posts"),
    path,
    options,
  )) as Array<Record<string, unknown> | null>

const ids = (found: Array<Record<string, unknown> | null>) => found.map((entry) => entry && entry.id)

test("the neighbours of an entry are read without the rest of the collection", async () => {
  for (const ask of [around, asked]) {
    reads = []
    expect(await ask("/p050", { fields: ["title"] })).toEqual([
      { id: "p049", path: "/p049", title: "P049" },
      { id: "p051", path: "/p051", title: "P051" },
    ])
    expect(total()).toBe(3)
  }
})

test("before and after, the ends of the collection and an unknown path", async () => {
  expect(ids(await around("/p050", { before: 3, after: 2 }))).toEqual(["p047", "p048", "p049", "p051", "p052"])
  expect(ids(await around("/p001", { before: 3, after: 0 }))).toEqual([null, null, "p000"])
  expect(ids(await around("/p298", { before: 0, after: 3 }))).toEqual(["p299", null, null])
  expect(await around("/p050", { before: 0, after: 0 })).toEqual([])
  reads = []
  for (const path of ["/none", "", "/p050 ", "/P050", "/p050\0", "/\ud800"])
    expect(await around(path)).toEqual([null, null])
})

test("an entry without a path is a neighbour, a draft is one to who reads drafts, and a path of two locales is the first of them", async () => {
  expect(await around("/p010")).toEqual([
    { id: "p009", path: "/p009" },
    { id: "p011", path: null },
  ])
  expect(ids(await around("/p020"))).toEqual(["p019", "p022"])
  expect(ids(await around("/p021"))).toEqual([null, null])
  expect(ids(await around("/p030"))).toEqual(["p029", "p031"])
  drafts = true
  expect(ids(await around("/p020"))).toEqual(["p019", "p021"])
  expect(ids(await around("/p021"))).toEqual(["p020", "p022"])
})

test("a collection with an order of its own keeps it", async () => {
  expect(ids(await around("/p001", {}, "dated"))).toEqual(["p002", "p000"])
})

test("a field that is none of the collection is refused as before", async () => {
  await expect(around("/p050", { fields: ["status"] })).rejects.toThrow(
    'queryCollection("posts"): "status" is not a field of the collection',
  )
  await expect(asked("/none", { fields: ["__proto__"] })).rejects.toThrow('a field may not name "__proto__"')
})

test("a page the reader may not open is passed over in reads of a bounded size, and no answer tells of it", async () => {
  setFileAccess(createFileAccess({ "/closed/**": { basicAuth: { username: "admin", password: "secret" } } }, true))
  try {
    const headers = (event: HamurEvent) => event.response.headers.get("cache-control")
    const beside = visit()
    expect(await asked("/p099", {}, beside)).toEqual([
      { id: "p098", path: "/p098" },
      { id: "p200", path: "/p200" },
    ])
    expect(total()).toBeLessThan(PAGES)
    expect(ids(await asked("/p201", { before: 3, after: 1 }))).toEqual(["p098", "p099", "p200", "p202"])
    const [away, closed, unknown] = [visit(), visit(), visit()]
    expect(ids(await asked("/p050", {}, away))).toEqual(["p049", "p051"])
    expect(await asked("/closed/150", {}, closed)).toEqual([null, null])
    expect(await asked("/none", {}, unknown)).toEqual([null, null])
    expect([beside, away, closed, unknown].map(headers)).toEqual(Array(4).fill("private, no-store"))
    const admin = createEvent(
      new Request("http://a.test/", { headers: { authorization: `Basic ${btoa("admin:secret")}` } }),
    )
    expect(ids(await asked("/p099", {}, admin))).toEqual(["p098", "p100"])
    expect(ids(await around("/p099"))).toEqual(["p098", "p100"])
  } finally {
    setFileAccess(undefined)
  }
})

test("the endpoint checks around", async () => {
  const ask = (near: unknown) =>
    answerQuery(store, { collection: "posts", query: {}, around: near }, accessFor(visit()))
  for (const [near, message] of [
    ["/a", 'around must be { path, before, after } (got "/a")'],
    [{ path: "/a", before: 1, after: 1, deep: 1 }, 'unknown key "deep"; around is { path, before, after }'],
    [{ path: 1, before: 1, after: 1 }, "around.path must be a string (got 1)"],
    [{ path: "/a", before: -1, after: 1 }, "around.before must be a non-negative integer"],
    [{ path: "/a", before: 1 }, "around.after must be a non-negative integer"],
  ] as const)
    await expect(ask(near)).rejects.toThrow(message)
})
