import { useDatabase, type Row } from "@hamur/db/server"
import type { LinkSource } from "hamur/server"

export const shareLinks: LinkSource = async ({ principal, resources, resourceType }) => {
  if (resourceType !== "Document") return []
  const db = useDatabase()
  const only = resources?.length === 1 ? resources[0] : undefined
  const rows = only
    ? await db.sql<Row<"shares">>`
        select document_id from shares where user_id = ${principal.id} and document_id = ${only.id}`
    : await db.sql<Row<"shares">>`select document_id from shares where user_id = ${principal.id}`
  return rows.map((row) => ({
    template: "shared",
    principal,
    resource: { type: "Document", id: row.document_id },
  }))
}
