import { Database } from "bun:sqlite"
import { afterEach, expect, test } from "bun:test"
import { AsyncLocalStorage } from "node:async_hooks"
import { createEntityStore, evaluate } from "../../authz/evaluate.ts"
import { parsePolicies } from "../../authz/parse.ts"
import { parseSchema } from "../../authz/schema.ts"
import { resolveSchema } from "../../authz/validate.ts"
import type { EntityRef } from "../../shared/authz.ts"
import { DiagnosticError } from "../../shared/diagnostic-link.ts"
import { defineCachedFunction } from "../cache.ts"
import { sharedRequestContext, useEvent, type RequestStore } from "../context.ts"
import { createEvent } from "../event.ts"
import { sqlFragment, type SqlFragment } from "../sql-fragment.ts"
import { memoryDriver } from "../storage/drivers/memory.ts"
import { mountStorage, unmountStorage } from "../storage/index.ts"
import { authorizedWhere } from "./authorized-where.ts"
import { defineEntities, setAuthz, type EntitySource } from "./define.ts"
import { createTableSource, type TableOptions } from "./table.ts"

const { schema } = resolveSchema([
  parseSchema(
    `entity User { name: String };
entity Workspace;
entity Folder in [Workspace];
entity Document in [Folder] {
  owner: User, title: String, size: Long, public: Bool, note?: String, at?: datetime, meta?: { a: Long },
  labels: Set<String>, editors: Set<User>
} tags String;
action view appliesTo { principal: [User], resource: [Document], context: { ip?: ipaddr } };`,
    "schema.cedarschema",
  ),
])

const join = (table: string) => ({ join: { table, key: "document_id", value: "value" } })
const OPTIONS: TableOptions = {
  table: "documents",
  attributes: {
    owner: { column: "owner_id", entity: "User" },
    title: "title",
    size: "size",
    public: { column: "is_public", boolean: true },
    note: "note",
    at: "at",
    meta: "meta",
    labels: join("labels"),
    editors: join("editors"),
  },
  parents: { folder_id: "Folder" },
}
type Dialect = "sqlite" | "postgres" | "mysql"

/** On SQLite the condition is made without a query; elsewhere `types` answers what the columns are. */
const table = (
  options: Partial<TableOptions> = {},
  dialect: Dialect = "sqlite",
  types: () => Record<string, string> = () => {
    throw new Error("the condition is made without a query")
  },
): EntitySource =>
  createTableSource({ ...OPTIONS, ...options }, () => ({
    dialect,
    sql: async () => Object.entries(types()).map(([k, t]) => ({ k, t })),
  }))

const ADA: EntityRef = { type: "User", id: "ada" }

async function where(
  text: string,
  {
    principal = ADA,
    Document = table(),
    ...options
  }: { principal?: EntityRef | null; Document?: EntitySource; alias?: string; context?: Record<string, unknown> } = {},
): Promise<SqlFragment> {
  const policies = parsePolicies(text, "docs.cedar").map((policy, at) => ({
    id: `p${at}`,
    source: `docs.cedar:${policy.loc.line}`,
    policy,
  }))
  const set = {
    entityTypes: schema.entityTypes,
    actions: { view: { type: "Action", id: "view", groups: [] } },
    contexts: { view: schema.actions.get('Action::"view"')!.appliesTo!.context },
    policies,
    index: { "view|User|Document": policies.map((_, at) => at) },
  }
  setAuthz({
    engine: () => import("./check.ts"),
    entities: async () => ({
      default: defineEntities({
        principal: () => principal,
        sources: {
          User: (ids) => ids.filter((id) => id !== "gone").map((id) => ({ id, attrs: { name: id } })),
          Folder: () => [],
          Document,
        },
      }),
    }),
    policies: async () => ({ default: set }),
    where: () => import("./where.ts"),
  })
  return authorizedWhere(createEvent(new Request("http://localhost/")), "view", "Document", options)
}

const failure = (run: Promise<unknown>) =>
  run.then(
    () => "",
    (error: Error) => (error instanceof DiagnosticError ? error.text : error.message),
  )

const when = (condition: string) => `permit (principal, action, resource) when { ${condition} };`
const ANY = "permit (principal, action, resource);"

afterEach(() => setAuthz(undefined))

test("no permit that can match, a null principal and one that does not exist are (1 = 0); a permit with no condition is (1 = 1)", async () => {
  const text = async (run: Promise<SqlFragment>) => (await run)[sqlFragment]("sqlite", 1)
  const none = { text: "(1 = 0)", values: [] }
  expect(await text(where(""))).toEqual(none)
  expect(await text(where(when(`principal == User::"eve"`)))).toEqual(none)
  expect(await text(where(ANY, { principal: null }))).toEqual(none)
  expect(await text(where(ANY, { principal: { type: "User", id: "gone" } }))).toEqual(none)
  expect(await text(where(ANY, { principal: { type: "Folder", id: "f" } }))).toEqual(none)
  expect(await text(where(`${ANY} forbid (principal, action, resource);`))).toEqual(none)
  expect(await text(where(ANY))).toEqual({ text: "(1 = 1)", values: [] })
  expect(await text(where(`${ANY} forbid (principal == User::"eve", action, resource);`))).toEqual({
    text: "(1 = 1)",
    values: [],
  })
})

test("each policy is a COALESCE, its values bound from the fragment's place", async () => {
  const fragment = await where(
    `${when("resource.owner == principal")} ${when("resource.public")}
     forbid (principal, action, resource) when { resource has note && resource.size > 10 };`,
    { alias: "d" },
  )
  const open = `(CASE CAST("d"."is_public" AS TEXT) COLLATE "C" WHEN 'true' THEN TRUE WHEN 'false' THEN FALSE WHEN '1' THEN TRUE WHEN '0' THEN FALSE END)`
  const size = `CAST("d"."size" AS TEXT) COLLATE "C"`
  const number = `CAST(CASE WHEN ${size} ~ '^(0|-?[1-9][0-9]{0,18})$' THEN ${size} END AS NUMERIC)`
  const long = `(CASE WHEN ${number} BETWEEN -9223372036854775808 AND 9223372036854775807 THEN ${number} END)`
  expect(fragment[sqlFragment]("postgres", 3)).toEqual({
    text:
      `((COALESCE((CAST("d"."owner_id" AS TEXT) COLLATE "C" = CAST($3 AS TEXT)), FALSE) OR COALESCE(${open}, FALSE))` +
      ` AND NOT (COALESCE((("d"."note" IS NOT NULL) AND (${long} > CAST($4 AS BIGINT))), FALSE))` +
      ` AND "d"."owner_id" IS NOT NULL AND ${open} IS NOT NULL AND ${long} IS NOT NULL)`,
    values: ["ada", 10n],
  })
  expect(fragment[sqlFragment]("mysql", 3).text).toContain(
    "(CAST(CONVERT(`d`.`owner_id` USING utf8mb4) AS BINARY) = CAST(CONVERT(? USING utf8mb4) AS BINARY))",
  )
  expect(fragment[sqlFragment]("sqlite", 3).text).toContain(`(CAST("d"."owner_id" AS TEXT) COLLATE BINARY = ?)`)
})

/** What the fragment puts before the condition itself, on a table whose `owner_id` has the type. */
async function seekOf(text: string, dialect: Dialect, type = "text", principal = ADA) {
  const types = { id: "uuid", owner_id: type, title: "text", folder_id: "text" }
  const Document = table({}, dialect, () => types)
  const made = (await where(text, { Document, principal }))[sqlFragment](dialect, 1)
  const [seek] = made.text.slice(1).split(/(?: AND )?\(COALESCE/)
  return { seek, values: made.values }
}

test("the condition starts with one an index serves, by the column's type", async () => {
  const owner = when("resource.owner == principal")
  const as = async (dialect: Dialect, type: string, id: string) =>
    (await seekOf(owner, dialect, type, { type: "User", id })).seek
  const uuid = "123e4567-e89b-12d3-a456-426614174000"
  const text = `(CAST("documents"."owner_id" AS TEXT) = CAST($1 AS TEXT))`
  expect(await as("postgres", "text", "ada")).toBe(text)
  expect(await as("postgres", "character varying", "7")).toBe(text)
  expect(await as("postgres", "integer", "7")).toBe(
    `(CAST("documents"."owner_id" AS integer) = CAST(CAST($1 AS TEXT) AS BIGINT))`,
  )
  expect(await as("postgres", "uuid", uuid)).toBe(
    `(CAST("documents"."owner_id" AS uuid) = CAST(CAST($1 AS TEXT) AS UUID))`,
  )
  const mysql = "(`documents`.`owner_id` = ?)"
  for (const [type, id] of [
    ["varchar(64) utf8mb4", "ädä"],
    ["char(36) ascii", uuid],
    ["longtext latin1", "ada"],
    ["bigint", "-7"],
    ["int(10) unsigned", "7"],
    ["bigint unsigned", "18446744073709551615"],
  ] as const)
    expect([type, await as("mysql", type, id)]).toEqual([type, mysql])
  for (const id of ["ada", "7", "0.3"])
    expect(await as("sqlite", "", id)).toBe(`(CAST("documents"."owner_id" AS TEXT) = ?)`)
})

test("where a type or a value makes such a condition unsure, the condition stands alone", async () => {
  const owner = when("resource.owner == principal")
  for (const [dialect, type, id] of [
    ["postgres", "character", "ada"],
    ["postgres", "citext", "ada"],
    ["postgres", "numeric", "7"],
    ["postgres", "integer", "07"],
    ["postgres", "bigint", "9223372036854775808"],
    ["postgres", "uuid", "123E4567-E89B-12D3-A456-426614174000"],
    ["mysql", "varchar(64) latin1", "ädä"],
    ["mysql", "char(36) utf8mb4", "ada "],
    ["mysql", "varchar(64) gbk", "ada"],
    ["mysql", "varbinary(64)", "ada"],
    ["mysql", "enum('ada') utf8mb4", "ada"],
    ["mysql", "json", "7"],
    ["mysql", "float", "7"],
    ["mysql", "int(5) unsigned zerofill", "7"],
    ["mysql", "bigint", "07"],
    ["mysql", "bigint unsigned", "18446744073709551616"],
  ] as const) {
    const { seek, values } = await seekOf(owner, dialect, type, { type: "User", id })
    expect([type, id, seek, values]).toEqual([type, id, "", [id]])
  }
})

test("every permit needs such a condition; an and needs one side, an or both, and nothing is bound for one that is dropped", async () => {
  const owner = "resource.owner == principal"
  const own = `CAST("documents"."owner_id" AS TEXT) = CAST($1 AS TEXT)`
  const seek = async (text: string) => {
    const found = await seekOf(text, "postgres")
    return [found.seek, found.values]
  }
  expect(await seek(when(`resource.size > 3 && ${owner}`))).toEqual([`(${own})`, ["ada", 3n]])
  expect(await seek(when(`${owner} && resource.title == "t"`))).toEqual([
    `((${own} AND CAST("documents"."title" AS TEXT) = CAST($2 AS TEXT)))`,
    ["ada", "t"],
  ])
  expect(await seek(`${when(owner)} ${when('["a", "b"].contains(resource.title)')}`)).toEqual([
    `(${own} OR CAST("documents"."title" AS TEXT) IN (CAST($2 AS TEXT), CAST($3 AS TEXT)))`,
    ["ada", "a", "b"],
  ])
  expect(await seek(`permit (principal, action, resource in Folder::"f");`)).toEqual([
    `((CAST("documents"."folder_id" AS TEXT) = CAST($1 AS TEXT)))`,
    ["f"],
  ])
  expect(await seek(`${when(owner)} forbid (principal, action, resource) when { resource.title == "t" };`)).toEqual([
    `(${own})`,
    ["ada", "t"],
  ])
  const alone: Array<[string, unknown[]]> = [
    [`${when(owner)} ${when("resource.public")}`, ["ada"]],
    [when(`${owner} || resource.size == 3`), ["ada", 3n]],
    [when(`resource.size > 3 && (${owner} || resource.title like "a*")`), [3n, "ada", "a%"]],
    [when(`!(${owner})`), ["ada"]],
    [when(`${owner} || resource == Document::"no uuid"`), ["ada", "no uuid"]],
    [`${ANY} forbid (principal, action, resource) when { ${owner} };`, ["ada"]],
  ]
  for (const [text, values] of alone)
    expect<unknown[]>([text, await seek(text)]).toEqual([
      text,
      [text.startsWith(ANY) ? "(1 = 1) AND NOT " : "", values],
    ])
})

test("a statement of mysql never binds more for it than the condition alone may", async () => {
  const list = (count: number) =>
    when(`[${Array.from({ length: count }, (_, at) => `User::"u${at}"`).join(", ")}].contains(resource.owner)`)
  expect((await seekOf(list(3), "mysql", "varchar(9) utf8mb4")).values).toHaveLength(6)
  expect((await seekOf(list(20_000), "mysql", "varchar(9) utf8mb4")).values).toHaveLength(20_000)
  expect((await seekOf(list(20_000), "postgres")).values).toHaveLength(20_000)
})

test("sqlite: every placeholder is a bare ? with a value of its own, which a driver that binds an array in order needs", async () => {
  const text = [
    when("resource.owner == principal && resource.size > 3"),
    when(`["a", "b\\0"].contains(resource.title) && resource.title like "*"`),
    `forbid (principal, action, resource) when { resource.owner == User::"eve" };`,
  ].join("\n")
  const made = (await where(text))[sqlFragment]("sqlite", 4)
  expect(made.text).toStartWith("((CAST")
  expect([...made.text.match(/\?[0-9]*/g)!]).toEqual(made.values.map(() => "?"))
})

test("sqlite: the condition stands alone where the values of both would leave a D1 query few of its 100", async () => {
  const titles = (count: number) =>
    when(Array.from({ length: count }, (_, at) => `resource.title == "t${at}"`).join(" || "))
  const count = async (titled: number, first: number) =>
    (await where(titles(titled)))[sqlFragment]("sqlite", first).values.length
  expect(await count(25, 1)).toBe(50)
  expect(await count(26, 1)).toBe(26)
  expect(await count(1, 49)).toBe(2)
  expect(await count(1, 50)).toBe(1)
})

test("the types of the columns are read once", async () => {
  let reads = 0
  const Document = table({}, "postgres", () => {
    reads++
    return { owner_id: "text" }
  })
  for (let at = 0; at < 3; at++) await where(when("resource.owner == principal"), { Document })
  expect(reads).toBe(1)
})

test("a read of the types that fails leaves the condition alone, and the next list reads them again", async () => {
  let reads = 0
  const Document = table({}, "postgres", () => {
    if (++reads === 1) throw new Error("db.sql was called inside db.transaction")
    return { owner_id: "text" }
  })
  const text = async () =>
    (await where(when("resource.owner == principal"), { Document }))[sqlFragment]("postgres", 1).text
  const condition = await text()
  expect(condition).toStartWith("((COALESCE(")
  expect(await text()).toBe(`((CAST("documents"."owner_id" AS TEXT) = CAST($1 AS TEXT)) AND ${condition.slice(1)}`)
  expect(await text()).toContain("AND (COALESCE(")
  expect(reads).toBe(2)
})

test("sqlite: an index serves the condition, and it still selects every value that reads as the id", async () => {
  const database = new Database(":memory:")
  database.run("create table documents (id text primary key, owner_id, title text, at integer)")
  const forms = ["'7'", "7", "7.0", "'07'", "' 7'", "x'37'", "x'3700'", "'ada'", "'Ada'", "'ada '", "x'616461'", "null"]
  for (const [at, form] of forms.entries()) database.run(`insert into documents values ('${at}', ${form}, 't', ${at})`)
  database.run("create index documents_owner on documents (owner_id)")
  database.run("create index documents_at on documents (at)")
  const list = async (id: string, condition: string, order = "") => {
    const fragment = await where(when(condition), { principal: { type: "User", id } })
    const { text, values } = fragment[sqlFragment]("sqlite", 1)
    const rows = (sql: string) => database.query<Record<string, string>, never[]>(sql).all(...(values as never[]))
    const sql = `select * from documents where ${text} ${order}`
    return {
      forms: rows(sql).map((row) => forms[Number(row.id)]),
      plan: rows(`explain query plan ${sql}`).map(({ detail }) => detail),
    }
  }
  const one = "resource.owner == principal"
  const many = `[principal, User::"eve"].contains(resource.owner)`
  // A user may own most rows, so an index on the bare column never takes the list from the one that has its order.
  expect((await list("ada", one, "order by at desc")).plan).toEqual(["SCAN documents USING INDEX documents_at"])
  database.run("create index documents_owner_at on documents (CAST(owner_id AS TEXT), at)")
  for (const condition of [one, many]) {
    const seven = await list("7", condition)
    expect(seven.forms.sort()).toEqual(["'7'", "7", "x'37'"])
    expect(seven.plan[0]).toBe("SEARCH documents USING INDEX documents_owner_at (<expr>=?)")
    expect((await list("ada", condition)).forms.sort()).toEqual(["'ada'", "x'616461'"])
    expect((await list("7.0", condition)).forms).toEqual(["7.0"])
  }
  expect((await list("ada", one, "order by at desc")).plan).toEqual([
    "SEARCH documents USING INDEX documents_owner_at (<expr>=?)",
  ])
  database.close()
})

test("a function source and a policy outside the translation table are refused", async () => {
  expect(await failure(where(ANY, { Document: () => [] }))).toBe(
    'authorizedWhere("view", "Document") needs a tableEntities source for Document; a function source cannot become SQL',
  )
  const cases: Array<[string, string]> = [
    [`resource.labels.containsAll(["a"])`, "resource.labels.containsAll(…)"],
    [String.raw`resource.title like "x\0secret"`, `resource.title like "…"`],
    ["resource.size + 1 > 5", "resource.size + 1"],
    ["-resource.size < 5", "-resource.size"],
    [`resource.at < datetime("2026-01-01")`, "resource.at < datetime(…)"],
    ["resource.meta.a == 1", "resource.meta.a"],
    [`resource.hasTag("a")`, "resource.hasTag(…)"],
    [`resource.getTag("a") == "b"`, "resource.getTag(…)"],
    [`resource.owner.name == "x"`, "resource.owner.name"],
    [`resource.owner.name like "x*"`, "resource.owner.name"],
    ["resource.title == resource.note", "resource.title == resource.note"],
    [`["a"].containsAll([resource.title])`, "[…].containsAll(…)"],
    [`["a"].contains(resource.owner.name)`, "resource.owner.name"],
    ["principal in resource.owner", "principal in resource.owner"],
    [`(if resource.public then "a" else "b") == "a"`, `(…) == "a"`],
  ]
  const refused = (use: string) =>
    `authorizedWhere("view", "Document"): Cedar policy "p1" (docs.cedar:2) uses ${use}, which has no SQL form; list with canEach instead`
  for (const [condition, use] of cases) expect(await failure(where(`${ANY}\n${when(condition)}`))).toBe(refused(use))
})

test("an ancestor that only a closure table reaches is refused without one, as a forbid that misses it would let the row through", async () => {
  const text = `${ANY}\nforbid (principal, action, resource in Workspace::"w");`
  expect(await failure(where(text))).toBe(
    'authorizedWhere("view", "Document"): Cedar policy "p1" (docs.cedar:2) uses resource in Workspace::"w", which has no SQL form; list with canEach instead',
  )
  const ancestors = { table: "above", id: "document_id", type: "type", ancestor: "ancestor" }
  expect((await where(text, { Document: table({ ancestors }) }))[sqlFragment]("sqlite", 1).values).toEqual([
    "Workspace",
    "w",
  ])
  expect((await where(when(`resource in Folder::"f"`)))[sqlFragment]("sqlite", 1).values).toEqual(["f", "f"])
})

test("a list of any length is one value on SQLite wherever it is written, and nests nothing", async () => {
  const many = (item: (at: number) => string) => `[${Array.from({ length: 1500 }, (_, at) => item(at)).join(", ")}]`
  for (const [list, value, written] of [
    [many((at) => `"t${at}"`), "resource.title", 2],
    [many((at) => `"t${at}"`), "resource.note", 2],
    [many(String), "resource.size", 1],
    [many((at) => `User::"u${at}"`), "resource.owner", 2],
    [many((at) => `Document::"d${at}"`), "resource", 2],
  ] as const) {
    const { text, values } = (await where(when(`${list}.contains(${value})`)))[sqlFragment]("sqlite", 1)
    expect([value, values.length]).toEqual([value, written])
    expect(text.length).toBeLessThan(1000)
  }
})

test("a value that is not there makes a list of one, of many or of no fitting member err, negated too", async () => {
  const database = new Database(":memory:")
  database.run(
    "create table documents (id text, folder_id text, owner_id text, title text, size text, is_public int, note text)",
  )
  for (const [id, size, note] of [
    ["a", "1", "x"],
    ["b", "9007199254740993", "z"],
    ["c", "3", null],
  ])
    database.run("insert into documents values (?, 'f', 'ada', 't', ?, 1, ?)", [id!, size!, note!])
  const ids = async (condition: string) => {
    const { text, values } = (await where(when(condition)))[sqlFragment]("sqlite", 1)
    return database
      .query<{ id: string }, never[]>(`select id from documents where ${text} order by id`)
      .all(...(values as never[]))
      .map(({ id }) => id)
  }
  expect(await ids(`["x", "y"].contains(resource.note)`)).toEqual(["a"])
  expect(await ids(`!["x", "y"].contains(resource.note)`)).toEqual(["b"])
  expect(await ids(`!["x"].contains(resource.note)`)).toEqual(["b"])
  expect(await ids(`![1, true].contains(resource.note)`)).toEqual(["a", "b"])
  expect(await ids(`[1, 9007199254740993].contains(resource.size)`)).toEqual(["a", "b"])
  expect(await ids(`!([1, 9007199254740992].contains(resource.size))`)).toEqual(["b", "c"])
  expect(await ids(`[Document::"a", Document::"c", User::"b"].contains(resource)`)).toEqual(["a", "c"])
  expect(await ids(`[User::"b"].contains(resource)`)).toEqual([])
})

test("no cache stores an answer made with the condition, also when it selects nothing or fails", async () => {
  const context = sharedRequestContext(() => new AsyncLocalStorage<RequestStore>())!
  const base = "authorized-where-test"
  mountStorage(base, memoryDriver())
  const request = () => createEvent(new Request("http://localhost/"))
  const runTwice = async (key: string, check: () => unknown) => {
    let runs = 0
    const list = defineCachedFunction(
      async () => {
        await check()
        return ++runs
      },
      { maxAge: 60, base, getKey: () => key },
    )
    const call = () => context.run({ event: request() }, () => list())
    return [await call(), await call()]
  }
  try {
    expect(await runTwice("plain", () => {})).toEqual([1, 1])
    const cases = { rows: {}, nothing: { principal: null }, fails: { Document: () => [] } }
    for (const [name, options] of Object.entries(cases)) {
      expect(await failure(where(ANY, options))).toBe(
        name === "fails"
          ? 'authorizedWhere("view", "Document") needs a tableEntities source for Document; a function source cannot become SQL'
          : "",
      )
      const outside = request()
      for (const event of [useEvent, () => outside])
        expect(
          await runTwice(`${name} ${event.name}`, () => failure(authorizedWhere(event(), "view", "Document"))),
        ).toEqual([1, 2])
    }
  } finally {
    await unmountStorage(base)
  }
})

test("a branch the principal never takes is not translated", async () => {
  const text = when(`principal.name == "eve" && resource.labels.containsAll(["a"])`)
  expect((await where(text))[sqlFragment]("sqlite", 1).text).toBe("(1 = 0)")
})

test("a context, an alias, an identifier or a mapping that is wrong is refused", async () => {
  expect(await failure(where(ANY, { context: { ip: "10.0.0.1" } }))).toBe(
    'authorizedWhere got context = {"ip":"10.0.0.1"}; the schema declares { ip?: ipaddr } for action "view"',
  )
  expect(await failure(where(ANY, { alias: "d; --" }))).toBe(
    'authorizedWhere("view", "Document"): alias "d; --" is not an identifier',
  )
  expect(() => table({ table: 'a" b' })).toThrow(
    new DiagnosticError("HAMUR_E2308", 'tableEntities table "a\\" b" is not an identifier'),
  )
  const { title: _, ...attributes } = OPTIONS.attributes
  expect(await failure(where(when(`resource.title == "a"`), { Document: table({ attributes }) }))).toBe(
    'the tableEntities source for Document does not read attribute "title" as the schema declares it, String',
  )
})

test("a table source or a name that cannot become SQL has its code", async () => {
  const codeOf = (run: Promise<unknown>) =>
    run.then(
      () => "",
      (error: { code?: string }) => error.code ?? "",
    )
  expect(await codeOf(where(ANY, { Document: () => [] }))).toBe("HAMUR_E2310")
  expect(await codeOf(where(ANY, { alias: "d; --" }))).toBe("HAMUR_E2308")
  const { title: _, ...attributes } = OPTIONS.attributes
  expect(await codeOf(where(when(`resource.title == "a"`), { Document: table({ attributes }) }))).toBe("HAMUR_E2309")
  expect(await codeOf(where(`${ANY}\nforbid (principal, action, resource in Workspace::"w");`))).toBe("HAMUR_E1264")
})

test("nested resource tests select SQL only for the branch the principal takes", async () => {
  const condition = `if { names: ["resource", "ada"] }.names.contains(principal.name)
    then resource is Document in Folder::"f" else resource.labels.containsAll(["a"])`
  const actual = await where(when(condition))
  const direct = await where(when(`resource in Folder::"f"`))
  for (const dialect of ["sqlite", "mysql", "postgres"] as const) {
    expect(actual[sqlFragment](dialect, 2)).toEqual(direct[sqlFragment](dialect, 2))
    expect(actual[sqlFragment](dialect, 2).values).toEqual(dialect === "sqlite" ? ["f", "f"] : ["f"])
  }
  expect(await failure(where(when(condition), { principal: { type: "User", id: "bob" } }))).toContain(
    "resource.labels.containsAll(…)",
  )
})

test("known expressions bind the same values as literals and select the rows Cedar permits", async () => {
  const policies = `
    permit (principal, action, resource) when {
      if decimal("-1.0").lessThan(decimal("0.0")) && ["ada", "bob"].contains(principal.name)
      then resource.title == principal.name else false
    };
    forbid (principal, action, resource) when { resource.note == "secret" };
    forbid (principal, action, resource) when { context.ip.isIpv4() };`
  const actual = await where(policies)
  const literal = await where(
    `${when('resource.title == "ada"')} forbid (principal, action, resource) when { resource.note == "secret" };`,
  )
  for (const dialect of ["sqlite", "mysql", "postgres"] as const) {
    expect(actual[sqlFragment](dialect, 3)).toEqual(literal[sqlFragment](dialect, 3))
    expect(actual[sqlFragment](dialect, 3).values).toEqual([...(dialect === "sqlite" ? ["ada"] : []), "ada", "secret"])
  }

  const entries = parsePolicies(policies, "docs.cedar").map((policy, i) => ({ id: String(i), policy }))
  const database = new Database(":memory:")
  database.run("create table documents (id text, title text, note text)")
  const allowed: string[] = []
  for (const [id, title, note] of [
    ["a", "ada", null],
    ["b", "ada", "secret"],
    ["c", "bob", "ok"],
  ] as const) {
    database.run("insert into documents values (?, ?, ?)", [id, title, note])
    const resource = { type: "Document", id }
    const attrs = new Map<string, string>([["title", title]])
    if (note) attrs.set("note", note)
    const entities = createEntityStore([
      { uid: ADA, attrs: new Map([["name", "ada"]]), parents: [] },
      { uid: resource, attrs, parents: [] },
    ])
    const request = { principal: ADA, action: { type: "Action", id: "view" }, resource }
    if (evaluate(request, entries, entities).decision === "allow") allowed.push(id)
  }
  expect(allowed).toEqual(["a"])
  const { text, values } = actual[sqlFragment]("sqlite", 1)
  expect(database.query(`select id from documents where ${text} order by id`).values(...(values as never[]))).toEqual(
    allowed.map((id) => [id]),
  )
  database.close()
})
