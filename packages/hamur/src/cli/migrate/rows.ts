import type { MigrationRow, Rewrite, Status } from "./types.ts"

export const code = (text: string): string => `\`${text}\``
export const importedFrom = (name: string, from: string): string => `${code(name)} (${code(from)})`
export const capital = (word: string): string => word[0]!.toUpperCase() + word.slice(1)

/** The imports of one specifier: a binding named `name` (`undefined`: every binding), and the Hamur name it becomes. */
export function imports(
  from: string,
  list: Array<{ name?: string; hamur?: string; status: Status; note?: string; rewrite?: Rewrite }>,
): MigrationRow[] {
  return list.map(({ name, hamur = "–", status, note, rewrite }): MigrationRow => {
    const row: MigrationRow = {
      match: name === undefined ? { kind: "import", from } : { kind: "import", from, name },
      hamur,
      status,
    }
    if (note !== undefined) row.note = note
    if (rewrite !== undefined) row.rewrite = rewrite
    return row
  })
}

export function configKeys(list: Array<{ key: string; to?: string; status: Status; note: string }>): MigrationRow[] {
  return list.map(({ key, to, status, note }): MigrationRow => ({
    match: { kind: "config", key },
    hamur: to === undefined ? "–" : code(to),
    status,
    note,
  }))
}

export function exported(
  list: Array<{ name: string; hamur?: string; status: Status; note: string; transform?: string; files?: RegExp }>,
): MigrationRow[] {
  return list.map(({ name, hamur, status, note, transform, files }): MigrationRow => {
    const match: MigrationRow["match"] = files ? { kind: "export", name, files } : { kind: "export", name }
    const row: MigrationRow = { match, hamur: hamur ?? "–", status, note }
    if (transform !== undefined) row.rewrite = { kind: "transform", name: transform }
    return row
  })
}

/** A file convention: the first row whose glob matches a file is its row. */
export function convention(
  glob: string,
  hamur: string,
  note: string,
  options: { to?: string; status?: Status; transform?: string } = {},
): MigrationRow {
  const { to, status = "manual", transform } = options
  const row: MigrationRow = {
    match: { kind: "file", glob },
    hamur: status === "none" ? "–" : code(hamur),
    status,
    note,
  }
  if (to !== undefined) row.rewrite = { kind: "move", to }
  else if (transform !== undefined) row.rewrite = { kind: "transform", name: transform }
  return row
}
