import type { Database } from "@hamur/db"
import type { SqlFragment } from "hamur/server"
import { createSqlFragment, sqlFragment } from "hamur/server/internal"

export type Dialect = Database["dialect"]
type Value = string | number | boolean | null | Date
export type Bind = (value: Value) => string

/** The text of a fragment written into a statement where the text of it stands, its values bound there. */
export type Splice = (fragment: SqlFragment) => string

/** A statement written for the connection's dialect, every value bound. */
export const statement = (write: (bind: Bind, dialect: Dialect, splice: Splice) => string): SqlFragment =>
  createSqlFragment((dialect, first) => {
    const values: ReturnType<SqlFragment[typeof sqlFragment]>["values"] = []
    const splice: Splice = (fragment) => {
      const made = fragment[sqlFragment](dialect, first + values.length)
      values.push(...made.values)
      return made.text
    }
    const bind: Bind = (value) => {
      values.push(value)
      const index = first + values.length - 1
      return dialect === "postgres" ? `$${index}` : dialect === "sqlite" ? `?${index}` : "?"
    }
    return { text: write(bind, dialect, splice), values }
  })

/** A JSON column's value as the write binds it. */
export const jsonText = (value: unknown): string | null =>
  value === undefined || value === null ? null : JSON.stringify(value)

/** A value bound for a JSON column. */
export const bindJson = (bind: Bind, dialect: Dialect, value: unknown): string => {
  const text = jsonText(value)
  if (text === null || dialect === "sqlite") return bind(text)
  return dialect === "postgres" ? `CAST(CAST(${bind(text)} AS text) AS jsonb)` : `CAST(${bind(text)} AS JSON)`
}

/** A value in a select list, which postgres types only when it is cast. */
export const bindAs = (bind: Bind, dialect: Dialect, value: Value, type: "text" | "timestamptz"): string =>
  dialect === "postgres" ? `CAST(${bind(value)} AS ${type})` : bind(value)

/** A JSON column as read back: its text on SQLite, the value itself elsewhere, a string among them. */
export const readJson = (dialect: Dialect, value: unknown) =>
  dialect === "sqlite" && typeof value === "string" ? JSON.parse(value) : value
