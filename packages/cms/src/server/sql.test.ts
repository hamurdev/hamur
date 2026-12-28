import { expect, test } from "bun:test"
import { sqlFragment } from "hamur/server/internal"
import { appGrant } from "@hamur/content/db"
import { entryGates } from "./entries.ts"
import { statement, bindJson, readJson } from "./sql.ts"

for (const dialect of ["sqlite", "mysql", "postgres"] as const) {
  test(`${dialect} keeps nested preview and draft binds in SQL order`, () => {
    const now = new Date(0)
    const drafts = statement((bind) => "author = " + bind("ada"))
    const gates = entryGates(appGrant("posts"), {
      tenant: "shop",
      now,
      preview: { collection: "posts", id: "one" },
      drafts,
    })
    const query = statement(
      (bind, d, splice) => bindJson(bind, d, "title") + " WHERE " + splice(gates) + " LIMIT " + bind(1),
    )
    const col = (s: string) => (dialect === "mysql" ? "`" + s + "`" : '"' + s + '"')
    const p = (n: number) => (dialect === "mysql" ? "?" : (dialect === "sqlite" ? "?" : "$") + n)
    const first =
      dialect === "mysql" ? "CAST(? AS JSON)" : dialect === "sqlite" ? "?3" : "CAST(CAST($3 AS text) AS jsonb)"
    expect(query[sqlFragment](dialect, 3)).toEqual({
      text: `${first} WHERE ${col("tenant_id")} = ${p(4)} AND (${col("collection")} IN (${p(5)})) AND (${col("id")} = ${p(6)} OR author = ${p(7)} OR (${col("status")} IN ('published', 'scheduled') AND ${col("published_at")} <= ${p(8)} AND (${col("unpublish_at")} IS NULL OR ${col("unpublish_at")} > ${p(9)}))) AND ${col("hidden")} = 0 AND ${col("trashed_at")} IS NULL LIMIT ${p(10)}`,
      values: ['"title"', "shop", "posts", "one", "ada", now, now, 1],
    })
    expect(readJson(dialect, "false")).toBe(dialect === "sqlite" ? false : "false")
  })
}
