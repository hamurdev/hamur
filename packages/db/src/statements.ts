import type { Dialect } from "./types.ts"

const DOLLAR = /^\$(?:[A-Za-z_\u0080-\uffff][A-Za-z0-9_\u0080-\uffff]*)?\$/
const WORD = /[a-z0-9_$\u0080-\uffff]/i

export function dollarStringEnd(sql: string, start: number): number | undefined {
  if (start && WORD.test(sql[start - 1]!)) return
  const tag = DOLLAR.exec(sql.slice(start))?.[0]
  if (!tag) return
  const end = sql.indexOf(tag, start + tag.length)
  return end < 0 ? sql.length : end + tag.length
}

/** Split on unquoted semicolons. MySQL migration files run one statement at a time, including inside routine bodies. */
export function splitStatements(dialect: Dialect, sql: string): string[] {
  const mysql = dialect === "mysql"
  const postgres = dialect === "postgres"
  const statements: string[] = []
  let current = ""
  for (let i = 0; i < sql.length; i++) {
    const char = sql[i]!
    const next = sql[i + 1]
    const dollar = postgres && char === "$" ? dollarStringEnd(sql, i) : undefined
    if (dollar !== undefined) {
      current += sql.slice(i, dollar)
      i = dollar - 1
    } else if (char === "'" || char === '"' || (!postgres && char === "`") || (dialect === "sqlite" && char === "[")) {
      const close = char === "[" ? "]" : char
      const escapes = mysql
        ? char !== "`"
        : postgres && char === "'" && sql[i - 1]?.toLowerCase() === "e" && !WORD.test(sql[i - 2] ?? "")
      let end = i + 1
      while (end < sql.length) {
        if (escapes && sql[end] === "\\") end += 2
        else if (sql[end] === close && close !== "]" && sql[end + 1] === close) end += 2
        else if (sql[end] === close) break
        else end++
      }
      current += sql.slice(i, end + 1)
      i = end
    } else if (
      (char === "-" && next === "-" && (!mysql || sql[i + 2] === undefined || /\s/.test(sql[i + 2]!))) ||
      (mysql && char === "#")
    ) {
      while (i < sql.length && sql[i] !== "\n" && !(postgres && sql[i] === "\r")) i++
      current += "\n"
    } else if (char === "/" && next === "*") {
      let depth = 1
      let stop = i + 2
      while (stop < sql.length && depth) {
        if (postgres && sql.startsWith("/*", stop)) {
          depth++
          stop += 2
        } else if (sql.startsWith("*/", stop)) {
          depth--
          stop += 2
        } else stop++
      }
      // MySQL executes versioned comments and reads optimizer hints.
      current += mysql && (sql[i + 2] === "!" || sql[i + 2] === "+") ? sql.slice(i, stop) : " "
      i = stop - 1
    } else if (char === ";") {
      if (current.trim()) statements.push(current.trim())
      current = ""
    } else current += char
  }
  if (current.trim()) statements.push(current.trim())
  return statements
}
