import { closing, parseImports, type Edit, type ImportStatement } from "../../build/source-scan.ts"
import { usesOf } from "./load-file.ts"

export const used = (masked: string, name: string): boolean => usesOf(masked, name).length > 0

/** `masked` with every import statement blanked, so a name found in it is a use. */
export function withoutImports(masked: string, statements: ImportStatement[]): string {
  let out = masked
  for (const statement of statements)
    out =
      out.slice(0, statement.start) +
      out.slice(statement.start, statement.end).replace(/[^\n]/g, " ") +
      out.slice(statement.end)
  return out
}

/** The local names an import statement binds; for `import type { A, B as C }`, read from its clause. */
export function namesOf(source: string, statement: ImportStatement): string[] {
  if (!statement.typeOnly || !statement.clause) return statement.bindings.map((binding) => binding.local)
  const clause = source.slice(statement.clause.start, statement.clause.end).replace(/^\s*type\b/, "")
  return clause
    .replace(/[{}]/g, ",")
    .split(",")
    .map((part) => part.trim().split(/\s+/).at(-1) ?? "")
    .filter((name) => /^[A-Za-z_$][\w$]*$/.test(name) && name !== "type")
}

const TOP_LEVEL =
  /(?<![\w$.])(?:function\s*\*?\s*|class\s+|(?:const|let|var|interface|type|enum)\s+)([A-Za-z_$][\w$]*)/g

/** The names masked code declares outside every brace. */
export function topLevel(masked: string): Set<string> {
  const names = new Set<string>()
  let depth = 0
  let cursor = 0
  for (const match of masked.matchAll(TOP_LEVEL)) {
    while (cursor < match.index) {
      const char = masked[cursor++]
      if (char === "{") depth++
      else if (char === "}") depth--
    }
    if (depth === 0) names.add(match[1]!)
  }
  return names
}

export const CONTINUES_AFTER = /[=|&,<(:?.]$/
export const CONTINUES_BEFORE = /^[|&=.?:<>,)\]}]/

/** The offsets of the top-level `type` or `interface` declaration of `name`, with an `export` before it and its `;`. */
export function typeDeclaration(masked: string, name: string): { start: number; end: number } | undefined {
  const found = new RegExp(
    `(?<![\\w$.])(?:export\\s+)?(?:declare\\s+)?(type|interface)\\s+${name.replace(/\$/g, "\\$")}(?![\\w$])`,
  ).exec(masked)
  if (!found) return undefined
  let depth = 0
  for (let i = found.index + found[0].length; i < masked.length; i++) {
    const c = masked[i]!
    if (c === "(" || c === "[" || c === "{" || (c === "<" && found[1] === "type")) depth++
    else if (c === ")" || c === "]" || c === "}" || (c === ">" && masked[i - 1] !== "=" && found[1] === "type")) {
      depth--
      if (depth === 0 && c === "}" && found[1] === "interface") return { start: found.index, end: i + 1 }
    } else if (depth === 0 && c === ";") return { start: found.index, end: i + 1 }
    else if (depth === 0 && c === "\n" && found[1] === "type") {
      const before = masked.slice(found.index, i).trimEnd()
      const after = masked.slice(i).trimStart()
      if (!CONTINUES_AFTER.test(before) && !CONTINUES_BEFORE.test(after)) return { start: found.index, end: i }
    }
  }
  return depth === 0 ? { start: found.index, end: masked.length } : undefined
}

const functionDeclaration = (name: string): RegExp =>
  new RegExp(`^export\\s+(?:async\\s+)?function\\s+${name.replace(/\$/g, "\\$")}\\s*\\(`)
const constDeclaration = (name: string): RegExp =>
  new RegExp(`^export\\s+const\\s+${name.replace(/\$/g, "\\$")}\\s*(:[^=]*)?=\\s*`)
const FUNCTION_VALUE = /^(?:async\s*)?(?:function\b\s*(?:[A-Za-z_$][\w$]*)?\s*)?\(/

export interface Declaration {
  /** The statement, from `export` to its end. */
  end: number
  params: { open: number; close: number }
  body: { open: number; close: number }
  /** The edits that make the statement a declaration of the module, without `export` and a type. */
  edits: Edit[]
}

/** The end of the expression that starts at `from`: its `;`, the bracket around it, or the line break after which no line goes on with it. */
function expressionEnd(masked: string, from: number): number {
  let depth = 0
  for (let i = from; i < masked.length; i++) {
    const c = masked[i]!
    if ("([{".includes(c)) depth++
    else if (")]}".includes(c) && depth-- === 0) return i
    else if (depth === 0 && c === ";") return i
    else if (depth === 0 && c === "\n") {
      const before = masked.slice(from, i).trimEnd()
      if (before && !CONTINUES_AFTER.test(before) && !CONTINUES_BEFORE.test(masked.slice(i).trimStart())) return i
    }
  }
  return masked.length
}

/** `export const getServerSideProps = async (ctx) => { … }` or `export async function getServerSideProps(ctx) { … }`, at `at`; `name` is another exported function's, which may be an arrow function with an expression for its body. */
export function declarationAt(masked: string, at: number, name?: string): Declaration | undefined {
  const text = masked.slice(at)
  const edits: Edit[] = [{ start: at, end: at + /^export\s+/.exec(text)![0].length, text: "" }]
  let open: number
  let arrow = false
  const declared = functionDeclaration(name ?? "getServerSideProps").exec(text)
  if (declared) open = at + declared[0].length - 1
  else {
    const constant = constDeclaration(name ?? "getServerSideProps").exec(text)
    if (!constant) return undefined
    if (constant[1]) {
      const start = at + constant[0].indexOf(constant[1])
      edits.push({ start, end: start + constant[1].length, text: " " })
    }
    const value = at + constant[0].length
    const head = FUNCTION_VALUE.exec(masked.slice(value))
    if (!head) return undefined
    open = value + head[0].length - 1
    arrow = !head[0].includes("function")
  }
  const close = closing(masked, open)
  if (close === -1) return undefined
  const before = (arrow ? /^\s*(?::[^=]*?)?=>\s*\{/ : /^\s*\{/).exec(masked.slice(close + 1))
  if (!before) {
    const expression = name !== undefined && arrow && /^\s*(?::[^=]*?)?=>\s*/.exec(masked.slice(close + 1))
    if (!expression) return undefined
    const start = close + 1 + expression[0].length
    const last = expressionEnd(masked, start)
    return {
      end: last + (masked[last] === ";" ? 1 : 0),
      params: { open, close },
      body: { open: start - 1, close: last },
      edits,
    }
  }
  const body = close + before[0].length
  const end = closing(masked, body)
  if (end === -1) return undefined
  return {
    end: end + 1 + (/^[ \t]*;/.exec(masked.slice(end + 1))?.[0].length ?? 0),
    params: { open, close },
    body: { open: body, close: end },
    edits,
  }
}

/** Why a page cannot take its data from the adapter's `useData`: the name is in it already. */
export function namesUseData(source: string, masked: string): string | undefined {
  const statements = parseImports(source, masked)
  return used(withoutImports(masked, statements), "useData") ||
    statements.some((statement) => namesOf(source, statement).includes("useData"))
    ? "the page has a `useData` of its own; rename it, or write the handler and the `reads` by hand"
    : undefined
}
