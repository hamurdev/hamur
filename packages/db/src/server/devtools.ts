/// <reference path="../env.d.ts" />
import { migrations } from "#hamur/db/migrations"
import { splitStatements } from "../statements.ts"
import { migrationStatus } from "../runtime/migrate.ts"
import type { Database, Dialect } from "../types.ts"
import { active, databases } from "./databases.ts"

/** Rows per page of the Database tab. */
export const PAGE_SIZE = 50
/** The rows one SQL run answers at most. */
export const QUERY_ROWS_MAX = 500
export const SQL_MAX_LENGTH = 100_000
const BODY_MAX_BYTES = 1024 * 1024

const JSON_HEADERS = {
  "content-type": "application/json",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
}

const answer = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...headers } })

const failure = (message: string, status: number, headers: Record<string, string> = {}): Response =>
  answer({ error: message }, status, headers)

const wrongMethod = (name: string, method: string): Response =>
  failure(`Devtools data route ${JSON.stringify(name)} answers ${method}`, 405, { allow: method })

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** The router decodes escapes, so `/_hamur/devtool%73/…` reaches these handlers too; only the literal path is answered. */
function notLiteral(request: Request, name: string): Response | undefined {
  const { pathname } = new URL(request.url)
  return pathname.endsWith(`/_hamur/devtools/api/db/${name}`)
    ? undefined
    : failure(`No devtools data route ${JSON.stringify(`db/${name}`)}`, 404)
}

const TABLES: Record<Dialect, string> = {
  sqlite:
    "select name from sqlite_master where type in ('table', 'view') and lower(substr(name, 1, 7)) <> 'sqlite_' order by name",
  postgres:
    "select table_name as name from information_schema.tables where table_schema = current_schema() order by table_name",
  mysql: "select table_name as name from information_schema.tables where table_schema = database() order by table_name",
}

/** A template of one string, so a statement typed in the tab runs through `db.sql` with no value bound. */
const statement = (text: string): TemplateStringsArray =>
  Object.assign([text], { raw: [text] }) as unknown as TemplateStringsArray

const quoted = (dialect: Dialect, name: string): string =>
  dialect === "mysql" ? `\`${name.replaceAll("`", "``")}\`` : `"${name.replaceAll('"', '""')}"`

/** A row as JSON: a bigint as its digits, bytes as `0x<hex>`. */
export function jsonRow(row: Record<string, unknown>): Record<string, unknown> {
  const cell = (value: unknown): unknown => {
    if (typeof value === "bigint") return value.toString()
    if (value instanceof Uint8Array)
      return `0x${Array.from(value, (byte) => byte.toString(16).padStart(2, "0")).join("")}`
    return value
  }
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, cell(value)]))
}

function connectionOf(url: URL): Database | Response {
  const name = url.searchParams.get("connection") || "default"
  if (!Object.hasOwn(active, name))
    return failure(`No database ${JSON.stringify(name)}: set db.connections.${name} in hamur.config.ts`, 404)
  return databases.use(name)
}

async function tableNames(db: Database): Promise<string[]> {
  const rows = await db.sql<{ name: unknown }>(statement(TABLES[db.dialect]))
  return rows.map((row) => String(row.name))
}

/** `GET api/db/tables?connection=<c>`: `{ connection, connections, dialect, tables }`. */
export async function answerTables(request: Request): Promise<Response> {
  const refused = notLiteral(request, "tables")
  if (refused) return refused
  if (request.method !== "GET") return wrongMethod("db/tables", "GET")
  const db = connectionOf(new URL(request.url))
  if (db instanceof Response) return db
  try {
    return answer({
      connection: db.name,
      connections: Object.keys(active),
      dialect: db.dialect,
      tables: await tableNames(db),
    })
  } catch (error) {
    return failure(messageOf(error), 500)
  }
}

/** `GET api/db/rows?connection=<c>&table=<t>&page=<n>`: one page of 50 rows of a table the connection lists, and its row count. */
export async function answerRows(request: Request): Promise<Response> {
  const refused = notLiteral(request, "rows")
  if (refused) return refused
  if (request.method !== "GET") return wrongMethod("db/rows", "GET")
  const url = new URL(request.url)
  const db = connectionOf(url)
  if (db instanceof Response) return db
  const table = url.searchParams.get("table") ?? ""
  const page = Number(url.searchParams.get("page") ?? "1")
  if (!Number.isSafeInteger(page) || page < 1)
    return failure(`page must be a whole number from 1 (got ${JSON.stringify(url.searchParams.get("page"))})`, 400)
  try {
    if (!(await tableNames(db)).includes(table))
      return failure(`No table ${JSON.stringify(table)} in database ${JSON.stringify(db.name)}`, 404)
    const name = quoted(db.dialect, table)
    const [count] = await db.sql<{ n: unknown }>(statement(`select count(*) as n from ${name}`))
    const rows = await db.sql(statement(`select * from ${name} limit ${PAGE_SIZE} offset ${(page - 1) * PAGE_SIZE}`))
    return answer({
      table,
      page,
      pageSize: PAGE_SIZE,
      total: Number(count?.n ?? 0),
      columns: Object.keys(rows[0] ?? {}),
      rows: rows.map(jsonRow),
    })
  } catch (error) {
    return failure(messageOf(error), 500)
  }
}

/** The one statement of `sql`, or the message of why it is refused. */
export function oneStatement(sql: unknown, dialect: Dialect): string | { error: string } {
  if (typeof sql !== "string") return { error: "The body must be { sql: string, connection?: string }" }
  if (sql.length > SQL_MAX_LENGTH) return { error: `A statement is at most ${SQL_MAX_LENGTH} characters` }
  const statements = splitStatements(dialect, sql)
  if (!statements.length) return { error: "The SQL box holds no statement" }
  if (statements.length > 1) return { error: `The SQL box runs one statement at a time (got ${statements.length})` }
  return statements[0]!
}

/** A write, including a data-changing CTE, must stay at the top level. MySQL resolves derived column names before execution. */
export async function capped(db: Database, sql: string): Promise<Array<Record<string, unknown>>> {
  const read = /^\s*(select|with)\b/i.test(sql)
  const topLevel =
    (/^\s*with\b/i.test(sql) && /\b(insert|update|delete|replace|merge)\b/i.test(sql)) ||
    (db.dialect !== "sqlite" && /\binto\b/i.test(sql)) ||
    (db.dialect === "mysql" && /\b(sql_calc_found_rows|procedure)\b/i.test(sql))
  if (!read || topLevel) return db.sql(statement(sql))
  try {
    return await db.sql(statement(`select * from (${sql}) as hamur_devtools_query limit ${QUERY_ROWS_MAX + 1}`))
  } catch (error) {
    if (db.dialect !== "mysql" || (error as { errno?: unknown } | null)?.errno !== 1060) throw error
    return db.sql(statement(sql))
  }
}

/** `POST api/db/query` `{ sql, connection? }`: runs one statement and answers `{ columns, rows, truncated, ms }`, at most 500 rows. */
export async function answerQuery(request: Request): Promise<Response> {
  const refused = notLiteral(request, "query")
  if (refused) return refused
  if (request.method !== "POST") return wrongMethod("db/query", "POST")
  if (request.headers.get("content-type")?.split(";")[0]!.trim().toLowerCase() !== "application/json")
    return failure("The body must be JSON", 400)
  if (Number(request.headers.get("content-length") ?? 0) > BODY_MAX_BYTES)
    return failure(`The body is over ${BODY_MAX_BYTES} bytes`, 413)
  const bytes = await request.arrayBuffer()
  if (bytes.byteLength > BODY_MAX_BYTES) return failure(`The body is over ${BODY_MAX_BYTES} bytes`, 413)
  let body: { sql?: unknown; connection?: unknown }
  try {
    body = JSON.parse(new TextDecoder().decode(bytes)) ?? {}
  } catch {
    return failure("The body must be JSON", 400)
  }
  if (body.connection !== undefined && typeof body.connection !== "string")
    return failure("connection must be a string", 400)
  const url = new URL(request.url)
  if (body.connection) url.searchParams.set("connection", body.connection)
  const db = connectionOf(url)
  if (db instanceof Response) return db
  const sql = oneStatement(body.sql, db.dialect)
  if (typeof sql !== "string") return failure(sql.error, 400)
  const started = performance.now()
  try {
    const rows = await capped(db, sql)
    return answer({
      columns: Object.keys(rows[0] ?? {}),
      rows: rows.slice(0, QUERY_ROWS_MAX).map(jsonRow),
      truncated: rows.length > QUERY_ROWS_MAX,
      ms: Math.round(performance.now() - started),
    })
  } catch (error) {
    return failure(messageOf(error), 400)
  }
}

/** `GET api/db/migrations?connection=<c>`: each migration with its state, as `hamur db status` reads it. */
export async function answerMigrations(request: Request): Promise<Response> {
  const refused = notLiteral(request, "migrations")
  if (refused) return refused
  if (request.method !== "GET") return wrongMethod("db/migrations", "GET")
  const db = connectionOf(new URL(request.url))
  if (db instanceof Response) return db
  try {
    return answer(await migrationStatus(db, migrations[db.name] ?? []))
  } catch (error) {
    return failure(messageOf(error), 500)
  }
}
