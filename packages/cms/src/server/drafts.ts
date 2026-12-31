import type { Database } from "@hamur/db"
import { authorizedWhere, type HamurEvent, type SqlFragment } from "hamur/server"
import { allow, scopesOf } from "./admin/access.ts"
import { changed, entryVersion } from "./publish.ts"
import { statement } from "./sql.ts"

export async function allowDraft(
  event: HamurEvent,
  db: Database,
  tenant: string,
  collection: string,
  id: string,
  version: number,
) {
  await allow(event, tenant, "Cms::readDrafts", { collection, id })
  const now = await entryVersion(db, tenant, collection, id)
  if (now !== version) throw changed(version, now)
}

const allowedRows = (event: HamurEvent) =>
  authorizedWhere(event, "Cms::readDrafts", "Cms::Entry", {
    alias: "e",
    context: scopesOf(event),
  })

const uid = (dialect: Database["dialect"], id: "id" | "entry_id") =>
  dialect === "mysql" ? `CONCAT(collection, '/', ${id})` : `collection || '/' || ${id}`

/**
 * Writes the condition on `cms_entries` of the rows of `tenant`, the request's site, in some collections that the request's user may do
 * `Cms::readDrafts` on, the question the entry's own page asks: a list holds no row that opening it would refuse. No row without a
 * signed-in user.
 */
export async function draftsReader(
  event: HamurEvent,
  tenant: string,
): Promise<(collections: readonly string[]) => SqlFragment> {
  const allowed = await allowedRows(event)
  return (collections) =>
    statement((bind, dialect, splice) => {
      if (!collections.length) return "(1 = 0)"
      const site = bind(tenant)
      const names = collections.map(bind).join(", ")
      // SQLite builds an IN list whole before the first row, Postgres plans it better than a condition per row. The unary +
      // keeps the collections from choosing the index, so the statement's ORDER BY can.
      if (dialect === "sqlite")
        return `(tenant_id = ${site} AND +collection IN (${names}) AND EXISTS (SELECT 1 FROM (SELECT tenant_id AS tenant_id, collection AS collection, id AS id, author AS author, status AS status, ${uid(dialect, "id")} AS uid) AS e WHERE ${splice(allowed)}))`
      return `(collection, id) IN (SELECT e.collection, e.id FROM (SELECT tenant_id, collection, id, author, status, ${uid(dialect, "id")} AS uid FROM cms_entries WHERE tenant_id = ${site} AND collection IN (${names})) AS e WHERE ${splice(allowed)})`
    })
}

/**
 * Whether `tenant` keeps a document that the request's user may not `Cms::readDrafts`: an entry, or a revision of one that is deleted, which
 * is asked as a draft without an author.
 */
export async function hidesDrafts(event: HamurEvent, db: Database, tenant: string): Promise<boolean> {
  const allowed = await allowedRows(event)
  const hidden = await db.first`${statement((bind, dialect, splice) => {
    const entries = `SELECT tenant_id, collection, id, author, status, ${uid(dialect, "id")} AS uid FROM cms_entries WHERE tenant_id = ${bind(tenant)}`
    const deleted = `SELECT tenant_id, collection, entry_id AS id, NULL AS author, 'draft' AS status, ${uid(dialect, "entry_id")} AS uid FROM cms_revisions WHERE tenant_id = ${bind(tenant)} AND (collection, entry_id) NOT IN (SELECT collection, id FROM cms_entries WHERE tenant_id = ${bind(tenant)})`
    return `SELECT e.id FROM (${entries} UNION ALL ${deleted}) AS e WHERE CASE WHEN ${splice(allowed)} THEN 1 ELSE 0 END = 0 LIMIT 1`
  })}`
  return hidden !== undefined
}

/** The condition of `draftsReader` for `collections`. */
export const readableDrafts = async (
  event: HamurEvent,
  tenant: string,
  collections: readonly string[],
): Promise<SqlFragment> => (await draftsReader(event, tenant))(collections)
