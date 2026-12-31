import { describe, expect, test } from "bun:test"
import type { HamurEvent } from "hamur/server"
import type { ContentEntry } from "../types.ts"
import {
  answerQuery,
  createQuery,
  QUERY_LIMITS,
  queryStore,
  runQuery,
  type CollectionQuery,
  type CollectionQueryBuilder,
  type QueryOperator,
} from "./query.ts"
import { entry, ORDER_CASES, THINGS, WHERE_CASES } from "./query-cases.ts"
import { setDbStore } from "./server-store.ts"
import { createStore } from "./store.ts"

const things = (order?: [string, "ASC" | "DESC"]) =>
  createQuery((query) =>
    Promise.resolve(runQuery("things", { type: "data", ...(order ? { order } : {}) }, THINGS, query)),
  )
const ids = async (builder: CollectionQueryBuilder): Promise<string[]> => (await builder.all()).map((item) => item.id)

describe("a fixed collection gives fixed results", () => {
  test("the table has at least 25 queries", () => expect(WHERE_CASES.length).toBeGreaterThanOrEqual(25))
  for (const [name, build, expected] of WHERE_CASES)
    test(name, async () => expect(await ids(build(things()))).toEqual(expected))
})

describe("order puts nulls first ascending and last descending, compares types and code points, and stacks", () => {
  for (const [name, build, expected] of ORDER_CASES)
    test(name, async () => expect(await ids(build(things()))).toEqual(expected))
})

test("without order the collection's order applies, else source order", async () => {
  expect(await ids(things(["date", "DESC"]))).toEqual(["c", "b", "a", "f", "d", "e"])
  expect(await ids(things(["date", "DESC"]).order("n", "ASC"))).toEqual(["f", "a", "b", "e", "c", "d"])
  expect(await ids(things())).toEqual(["a", "b", "c", "d", "e", "f"])
})

const PAGES = [
  entry("a", { path: "/one", date: "2024-01-02", tag: "x" }),
  entry("b", { path: "/two", date: "2024-01-03" }),
  entry("c", { path: "/one", date: "2024-01-02", tag: "y" }),
  entry("d", { date: "2024-01-01" }),
  entry("e", { path: "/three", tag: "x" }),
]
const at = (path: unknown, join: "AND" | "OR" = "AND") => ({ join, field: "path", operator: "=" as const, value: path })
const tagged = { join: "AND" as const, field: "tag", operator: "=" as const, value: "y" }
const ASKED: Array<[CollectionQuery, string[] | number]> = [
  [{ where: [at("/one")] }, ["a", "c"]],
  [{ where: [at("/one")], limit: 1 }, ["a"]],
  [{ where: [at("/one"), tagged] }, ["c"]],
  [{ where: [tagged, at("/one")] }, ["c"]],
  [{ where: [at("/one"), at("/two")] }, []],
  [{ where: [at("/one"), at("/two", "OR")] }, ["a", "b", "c"]],
  [{ where: [at("/none")] }, []],
  [{ where: [at("/one")], count: true }, 2],
  [{ where: [at("/one")], order: [["tag", "DESC"]] }, ["c", "a"]],
  [{ order: [["date", "ASC"]] }, ["e", "d", "a", "c", "b"]],
  [{ order: [["date", "DESC"]] }, ["b", "a", "c", "d", "e"]],
  [{ order: [["date", "DESC"]], skip: 1, limit: 2 }, ["a", "c"]],
  [{ order: [["date", "DESC"]], skip: 9 }, []],
  [{ order: [["date", "DESC"]], limit: 0 }, []],
  [{ order: [["date", "DESC"]], count: true }, 5],
  [{ limit: 2 }, ["a", "b"]],
  [
    { where: [{ join: "AND", field: "id", operator: "<>", value: "b" }], order: [["date", "DESC"]], skip: 1, limit: 2 },
    ["c", "d"],
  ],
]

test("a query answers the same however often its entries were asked, and each reader gets what it may see", () => {
  const entries = [...PAGES]
  const answer = (query: CollectionQuery, hidden?: string) => {
    const visible = hidden === undefined ? undefined : (one: ContentEntry) => one.id !== hidden
    const found = runQuery("pages", { type: "page" }, entries, query, visible)
    return typeof found === "number" ? found : found.map((one) => one.id)
  }
  for (let round = 0; round < 3; round++)
    for (const [query, expected] of ASKED) {
      expect(answer(query)).toEqual(expected)
      expect(answer(query, "a")).toEqual(
        typeof expected === "number" ? expected - 1 : runIds([...PAGES].slice(1), query),
      )
    }
  expect(entries).toEqual(PAGES)
})

const runIds = (entries: ContentEntry[], query: CollectionQuery) =>
  (runQuery("pages", { type: "page" }, entries, query) as ContentEntry[]).map((one) => one.id)

test("a caller that changes what it got changes no later answer", () => {
  const entries = [entry("a", { path: "/a", meta: { seen: false } })]
  for (const query of [{ where: [at("/a")] }, { order: [["id", "ASC"]] }] satisfies CollectionQuery[])
    for (let round = 0; round < 4; round++) {
      const found = runQuery("pages", { type: "page" }, entries, query) as Array<{ meta: { seen: boolean } }>
      expect(found).toEqual([expect.objectContaining({ meta: { seen: false } })])
      found[0]!.meta.seen = true
      found.pop()
    }
})

/** 100 entries that count how often `field` is read. */
function counted(field: "path" | "date") {
  const reads = { count: 0 }
  const entries = Array.from({ length: 100 }, (_, i) => {
    const one = entry(String(i), {})
    Object.defineProperty(one, field, {
      enumerable: true,
      get: () => (reads.count++, `/${String((i * 37) % 100).padStart(2, "0")}`),
    })
    return one
  })
  const read = (query: CollectionQuery) => {
    reads.count = 0
    runQuery("pages", { type: "page" }, entries, query)
    return reads.count
  }
  return read
}

test("entries asked by path again are not searched again", () => {
  const read = counted("path")
  const query = { where: [at("/05")], limit: 1 }
  expect(read(query)).toBeGreaterThanOrEqual(100)
  read(query)
  expect(read(query)).toBeLessThan(5)
  expect(read({ where: [at("/06")], limit: 1 })).toBeLessThan(5)
})

test("an order asked again is not sorted again, and a ninth order takes no other one's place", () => {
  const read = counted("date")
  const ordered = (more: number): CollectionQuery => ({
    order: [["date", "DESC"], ...Array.from({ length: more }, () => ["id", "ASC"] as [string, "ASC"])],
    limit: 2,
  })
  const orders = Array.from({ length: 9 }, (_, more) => ordered(more))
  for (const query of orders) {
    expect(read(query)).toBeGreaterThan(100)
    read(query)
  }
  for (const query of orders.slice(0, 8)) expect(read(query)).toBeLessThan(5)
  expect(read(orders[8]!)).toBeGreaterThan(100)
  expect(read(orders[0]!)).toBeLessThan(5)
})

test("a filtered order asked again reads no further than skip and limit", () => {
  const read = counted("date")
  const query: CollectionQuery = {
    where: [{ join: "AND", field: "date", operator: "IS NOT NULL" }],
    order: [["date", "DESC"]],
    skip: 3,
    limit: 2,
  }
  read(query)
  read(query)
  expect(read(query)).toBeLessThan(10)
  expect(read({ ...query, skip: 0, limit: 0 })).toBe(0)
})

test("skip, limit, first and count", async () => {
  expect((await things().where("b", "=", false).first())?.id).toBe("b")
  expect(await things().where("s", "=", "nope").first()).toBeUndefined()
  expect(await things().where("tags", "IN", ["y"]).limit(1).count()).toBe(2)
  expect(await things().count()).toBe(6)
})

test("select returns the fields asked for and always id; a dotted path keeps its object", async () => {
  expect(await things().where("n", "=", 1).select("s", "nil").all()).toEqual([{ id: "a", s: "apple", nil: null }])
  expect(await things().where("n", "=", 2).select("author.name").all()).toEqual([{ id: "b", author: { name: "Bob" } }])
  expect(await things().where("n", "=", 2).select("author.name", "author").all()).toEqual([
    { id: "b", author: { name: "Bob" } },
  ])
})

test("path(p) is where path = p, on a page collection", async () => {
  const pages = [entry("x", { path: "/x" }), entry("y", { path: "/y" })]
  const query = createQuery((q) => Promise.resolve(runQuery("pages", { type: "page" }, pages, q)))
  expect(await ids(query.path("/y"))).toEqual(["y"])
  await expect(things().path("/a").all()).rejects.toThrow(
    'queryCollection: unknown field "path" in collection "things"',
  )
})

test("a field path naming __proto__, constructor or prototype is refused everywhere, and no prototype is written", async () => {
  const toString = Object.prototype.toString
  for (const field of ["id.__proto__.toString", "author.constructor", "prototype"]) {
    const message = `queryCollection: a field may not name`
    expect(() => things().where(field, "=", 1)).toThrow(message)
    await expect(things().select(field).all()).rejects.toThrow(message)
    await expect(things().order(field, "ASC").all()).rejects.toThrow(message)
  }
  expect({}.toString).toBe(toString)
  expect(Object.hasOwn(Object.prototype, "x")).toBe(false)
})

test("a result is a copy: editing it does not change the store or the next query", async () => {
  const first = (await things().where("n", "=", 1).first())!
  first.s = "changed"
  ;(first.author as { name: string }).name = "changed"
  const picked = (await things().where("n", "=", 1).select("author").first())!
  ;(picked.author as { name: string }).name = "changed"
  expect(await things().where("n", "=", 1).first()).toMatchObject({ s: "apple", author: { name: "Ada" } })
})

test("select never replaces id: a path under id is left out", async () => {
  expect(await things().where("n", "=", 1).select("id.x", "s").all()).toEqual([{ id: "a", s: "apple" }])
})

test('LIKE "%a_" matches SQLite for ASCII: % any run, _ one character, case folded for A-Z only', async () => {
  const words = ["ab", "Ab", "AB", "a", "xaz", "aé", "a😀", "a_", "abc", "aéx", "ba", "äb", "ÄB"]
  const matched = runQuery(
    "w",
    { type: "data" },
    words.map((s, i) => entry(String(i), { s })),
    { where: [{ join: "AND", field: "s", operator: "LIKE", value: "%a_" }] },
  ) as ContentEntry[]
  expect(matched.map((item) => item.s)).toEqual(["ab", "Ab", "AB", "xaz", "aé", "a😀", "a_"])
  const numbers = runQuery("w", { type: "data" }, [entry("1", { v: 105 }), entry("2", { v: true })], {
    where: [{ join: "AND", field: "v", operator: "LIKE", value: "1%" }],
  }) as ContentEntry[]
  expect(numbers.map((item) => item.id)).toEqual(["1", "2"])
})

test('an unknown operator throws queryCollection: unknown operator "=="', () => {
  expect(() => things().where("n", "==" as QueryOperator, 1)).toThrow('queryCollection: unknown operator "=="')
})

test("an operator's value is checked when it is given", () => {
  expect(() => things().where("n", "BETWEEN", 3)).toThrow("queryCollection: BETWEEN takes [low, high] (got 3)")
  expect(() => things().where("n", "IN", "a")).toThrow('queryCollection: IN takes an array (got "a")')
  expect(() => things().where("s", "LIKE", 3)).toThrow("queryCollection: LIKE takes a string (got 3)")
  expect(() => things().where("n", ">", { a: 1 })).toThrow(
    'queryCollection: > takes a string, number, boolean or null (got {"a":1})',
  )
  expect(() => things().limit(-1)).toThrow("queryCollection: limit must be a non-negative integer")
})

test("an unknown field is refused at run", async () => {
  await expect(things().where("nope", "=", 1).all()).rejects.toThrow(
    'queryCollection: unknown field "nope" in collection "things"',
  )
  await expect(things().order("nope.x", "ASC").all()).rejects.toThrow(
    'queryCollection: unknown field "nope.x" in collection "things"',
  )
})

test("locale() is refused for a collection read at build, and takes a code", async () => {
  await expect(things().locale("fr").all()).rejects.toThrow(
    'queryCollection: collection "things" is read at build, and locale() needs store: "db" read at run time; use where("locale", "=", "fr")',
  )
  expect(() => things().locale("")).toThrow('queryCollection: locale must be the code of a locale (got "")')
})

describe("the endpoint's answers", () => {
  const store = createStore({
    things: { type: "data", expose: true, load: () => Promise.resolve({ default: THINGS }) },
    authors: {
      type: "data",
      expose: false,
      load: () => Promise.resolve({ default: [entry("ada", { email: "ada@example.com" })] }),
    },
  })
  const answer = (body: unknown) => answerQuery(store, body)
  const where = (field: string, operator: string, value?: unknown): CollectionQuery => ({
    where: [{ join: "AND", field, operator: operator as QueryOperator, ...(value === undefined ? {} : { value }) }],
  })

  test("a valid query gives the engine's result", async () => {
    expect(
      ((await answer({ collection: "things", query: { ...where("n", ">", 2), select: ["n"] } })) as unknown[]).length,
    ).toBe(3)
    expect(await answer({ collection: "things", query: { count: true } })).toBe(6)
    expect(await answer({ collection: "things" })).toHaveLength(6)
  })

  test.each<[string, unknown, string]>([
    ["an unknown collection", { collection: "nope", query: {} }, 'unknown collection "nope"'],
    ["an unexposed collection", { collection: "authors", query: {} }, 'collection "authors" is not exposed'],
    [
      "an unknown field",
      { collection: "things", query: where("nope", "=", 1) },
      'unknown field "nope" in collection "things"',
    ],
    ["an unknown operator", { collection: "things", query: where("n", "==", 1) }, 'unknown operator "=="'],
    ["a negative limit", { collection: "things", query: { limit: -1 } }, "limit must be a non-negative integer"],
    ["a fractional skip", { collection: "things", query: { skip: 1.5 } }, "skip must be a non-negative integer"],
    ["an unknown query key", { collection: "things", query: { $where: "1" } }, 'unknown query key "$where"'],
    [
      "an unknown body key",
      { collection: "things", query: {}, code: "x" },
      'unknown key "code"; the body is { collection, query }',
    ],
    ["a body that is not an object", ["things"], "the body must be { collection, query }"],
    [
      "a clause without join",
      { collection: "things", query: { where: [{ field: "n", operator: "=", value: 1 }] } },
      'join must be "AND" or "OR" (got undefined)',
    ],
    [
      "IN with a list too long",
      {
        collection: "things",
        query: where(
          "n",
          "IN",
          Array.from({ length: QUERY_LIMITS.values + 1 }, (_, i) => i),
        ),
      },
      `IN takes at most ${QUERY_LIMITS.values} values (got ${QUERY_LIMITS.values + 1})`,
    ],
    [
      "IN with an object in the list",
      { collection: "things", query: where("n", "IN", [{}]) },
      "IN takes strings, numbers, booleans or null (got [{}])",
    ],
    [
      "too many conditions",
      {
        collection: "things",
        query: {
          where: Array.from({ length: QUERY_LIMITS.conditions + 1 }, () => ({
            join: "AND",
            field: "n",
            operator: "IS NULL",
          })),
        },
      },
      `a query takes at most ${QUERY_LIMITS.conditions} conditions`,
    ],
    [
      "groups nested too deep",
      {
        collection: "things",
        query: {
          where: Array.from({ length: QUERY_LIMITS.depth }).reduce<unknown[]>(
            (inner) => [{ join: "AND", where: inner }],
            [],
          ),
        },
      },
      `groups nest at most ${QUERY_LIMITS.depth} deep`,
    ],
    [
      "a bad order direction",
      { collection: "things", query: { order: [["n", "UP"]] } },
      'order direction must be "ASC" or "DESC" (got "UP")',
    ],
    [
      "a select path through __proto__",
      { collection: "things", query: { select: ["id.__proto__.toString"] } },
      'a field may not name "__proto__" (got "id.__proto__.toString")',
    ],
    ["a value on IS NULL", { collection: "things", query: where("n", "IS NULL", 1) }, "IS NULL takes no value (got 1)"],
  ])("%s is refused", async (_, body, message) => {
    await expect(answer(body)).rejects.toThrow(message)
  })
})

test("a name the config does not have is asked of the database store, with the request and by the server's own query alone", async () => {
  const store = createStore({ things: { type: "data", expose: true, load: async () => ({ default: THINGS }) } })
  const asked: string[] = []
  const event = { request: new Request("http://a.test/") } as unknown as HamurEvent
  setDbStore({
    query: async () => THINGS.slice(0, 1),
    merge: async (_, files) => [...files],
    collection: async (name) => {
      asked.push(name)
      return name === "events" ? { type: "data" } : undefined
    },
  })
  try {
    expect(await queryStore(store, "events", { select: ["id"] }, event)).toEqual([{ id: THINGS[0]!.id }])
    await expect(queryStore(store, "gone", {}, event)).rejects.toThrow('unknown collection "gone"')
    await queryStore(store, "things", {}, event)
    expect(asked).toEqual(["events", "gone"])
    await expect(queryStore(store, "events", {})).rejects.toThrow('unknown collection "events"')
    await expect(answerQuery(store, { collection: "events", query: {} })).rejects.toThrow()
    expect(asked).toEqual(["events", "gone"])
  } finally {
    setDbStore(undefined as never)
  }
})
