import { posix } from "node:path"
import { applyEdits, closing, members, parseImports, type Edit } from "../../build/source-scan.ts"
import { exportsOf } from "./engine.ts"
import { capital } from "./rows.ts"
import { declarationAt, namesOf, topLevel, typeDeclaration, used, withoutImports, type Declaration } from "./source.ts"
import type { FixResult, SourceFile } from "./types.ts"

export const ENDPOINT_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]
/** The modules of SvelteKit 3 that Hamur has under another name, with the same exports. */
const RENAMED: Record<string, string> = {
  "$app/env/private": "#hamur/env/private",
  "$app/env/public": "#hamur/env/public",
}
export const GROUP = /^\(.*\)$/

/** The field of the event a function reads that Hamur's handler does not give it, or `undefined` when it reads only `allowed`. */
function otherField(masked: string, declaration: Declaration, allowed: string[]): string | undefined {
  const { params, body } = declaration
  const inside = masked.slice(params.open + 1, params.close)
  const start = inside.search(/\S/)
  if (start === -1) return undefined
  const first = params.open + 1 + start
  if (masked[first] === "{") {
    for (const member of members(masked, first, closing(masked, first))) {
      const text = masked.slice(member.start, member.end).trim()
      const key = /^[A-Za-z_$][\w$]*/.exec(text)?.[0]
      if (key === undefined || !allowed.includes(key)) return key ?? text
    }
    return undefined
  }
  const name = /^[A-Za-z_$][\w$]*/.exec(masked.slice(first))?.[0]
  if (name === undefined) return "its parameter"
  const text = masked.slice(body.open, body.close)
  for (const use of text.matchAll(new RegExp(`(?<![\\w$.])${name.replace(/\$/g, "\\$")}(?![\\w$])`, "g"))) {
    const field = /^\.([A-Za-z_$][\w$]*)/.exec(text.slice(use.index + name.length))?.[1]
    if (field === undefined || !allowed.includes(field)) return field ?? name
  }
  return undefined
}

interface Lifted {
  /** The exported function as a declaration of the new module. */
  text: string
  /** The import statements it needs, written for the new module, and then the type declarations of the file it uses. */
  copied: string[]
}

/** The exported function `name` of `file`, written for the module at `to`, or the reason it cannot be moved. */
export function lift(file: SourceFile, name: string, allowed: string[], to: string, owned: RegExp): Lifted | string {
  const { source, masked, path } = file
  const at = exportsOf(masked).find((entry) => entry.name === name)!.at
  const declaration = declarationAt(masked, at, name)
  if (!declaration) return "is not a function written in place; move it to a handler by hand"
  const read = otherField(masked, declaration, allowed)
  if (read !== undefined) return `reads \`${read}\` of the event; read the request from \`event\` in a handler by hand`
  const statements = parseImports(source, masked)
  const outside = withoutImports(masked, statements)
  let text = masked.slice(at, declaration.end)
  for (const edit of declaration.edits)
    text = text.slice(0, edit.start - at) + " ".repeat(edit.end - edit.start) + text.slice(edit.end - at)
  const declared = [...topLevel(outside)].filter((other) => other !== name)
  const types = new Map<string, { start: number; end: number }>()
  let reads = text
  for (let more = true; more;) {
    more = false
    for (const other of declared) {
      if (types.has(other) || !used(reads, other)) continue
      const range = typeDeclaration(outside, other)
      if (!range) return `uses \`${other}\`, declared in the file; move it to a handler by hand`
      types.set(other, range)
      reads += `\n${masked.slice(range.start, range.end)}`
      more = true
    }
  }
  const edits: Edit[] = [...declaration.edits]
  const copied: string[] = []
  for (const statement of statements) {
    const names = namesOf(source, statement).filter((local) => used(reads, local))
    if (!names.length) continue
    if (
      statement.specifier === "@sveltejs/kit" &&
      names.length === 1 &&
      names[0] === "json" &&
      statement.bindings.some((binding) => binding.local === "json" && binding.imported === "json")
    ) {
      const uses = [...text.matchAll(/(?<![\w$.])json(?![\w$])/g)]
      const calls = uses.filter((use) => /^\s*\(/.test(text.slice(use.index + 4)))
      if (uses.length !== calls.length) return "uses `json` other than as a call; move it to a handler by hand"
      for (const call of calls) edits.push({ start: at + call.index, end: at + call.index + 4, text: "Response.json" })
      continue
    }
    const renamed = RENAMED[statement.specifier]
    if (renamed === undefined && owned.test(statement.specifier))
      return `uses \`${names[0]}\` of \`${statement.specifier}\`; move it to a handler by hand`
    const written = source.slice(statement.start, statement.end)
    let specifier = renamed ?? statement.specifier
    if (specifier.startsWith(".")) {
      specifier = posix.relative(posix.dirname(to), posix.join(posix.dirname(path), specifier))
      if (!specifier.startsWith(".")) specifier = `./${specifier}`
    }
    const quote = /\bfrom\s*["']/.exec(masked.slice(statement.start, statement.end))!
    const quoted = quote.index + quote[0].length
    copied.push(written.slice(0, quoted) + specifier + written.slice(quoted + statement.specifier.length))
  }
  const shifted = edits.map((edit) => ({ start: edit.start - at, end: edit.end - at, text: edit.text }))
  const declarations = [...types.values()]
    .sort((a, b) => a.start - b.start)
    .map((range) => `\n${source.slice(range.start, range.end)}`)
  return { text: applyEdits(source.slice(at, declaration.end), shifted), copied: [...copied, ...declarations] }
}

/** The route of a folder of `src/routes/` with its words for a handler name, or why Hamur cannot write it. */
export function routeOf(folder: string): { route: string[]; words: string[] } | string {
  const route: string[] = []
  const words: string[] = []
  for (const segment of folder ? folder.split("/") : []) {
    if (GROUP.test(segment)) continue
    const rest = /^\[\.\.\.([A-Za-z_$][\w$]*)\]$/.exec(segment)
    if (rest) {
      route.push(`**:${rest[1]}`)
      words.push(rest[1]!)
      continue
    }
    const written = segment.replace(/\[([A-Za-z_$][\w$]*)\]/g, ":$1")
    if (/[[\]=]/.test(segment) && !/^:[A-Za-z_$][\w$]*$/.test(written))
      return "the folder name is not a route Hamur can write; write `defineHandler({ route, raw: true })` by hand"
    route.push(written)
    words.push(...segment.split(/[^A-Za-z0-9]+/).filter(Boolean))
  }
  return { route, words }
}

interface Endpoint {
  names: string[]
  route: string[]
  words: string[]
  serverPath: string
  owned: RegExp
}

export function rawEndpoint(file: SourceFile, { names, route, words, serverPath, owned }: Endpoint): FixResult {
  const leave = (reason: string): FixResult => ({ edits: [], left: [{ at: 0, reason }] })
  const methods = ENDPOINT_METHODS.filter((method) => names.includes(method))
  if (!methods.length) return leave("exports none of `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD` and `OPTIONS`")
  const copied = new Set<string>()
  const parts: string[] = []
  const door: string[] = []
  for (const method of methods) {
    const lifted = lift(file, method, ["params", "url", "request"], serverPath, owned)
    if (typeof lifted === "string") return leave(`\`${method}\` ${lifted}`)
    for (const line of lifted.copied) copied.add(line)
    const name = `${method.toLowerCase()}${words.map(capital).join("") || "Index"}`
    door.push(name)
    parts.push(
      `${lifted.text}\n\nexport const ${name} = defineHandler({\n  route: ${JSON.stringify(`/${route.join("/")}`)},\n  method: "${method}",\n  raw: true,\n  handler: (_, { event }) => ${method}({ params: event.params, url: event.url, request: event.request }),\n});\n`,
    )
  }
  const text = `${[`import { defineHandler } from "hamur/server";`, ...copied].join("\n")}\n\n${parts.join("\n")}`
  return { edits: [], left: [], files: [{ path: serverPath, text, door }] }
}
