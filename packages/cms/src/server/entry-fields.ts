import { ENTRY_NAMES } from "../body.ts"

/** The columns of `cms_entries` a query reads as entry fields; every other field is read from `data`. */
export const COLUMNS = Object.fromEntries(ENTRY_NAMES.map((name) => [name, name]))

/** Columns of publishing and of the row itself, never fields of an entry: the request's gates read them. */
export const INTERNAL = new Set([
  "status",
  "published_at",
  "unpublish_at",
  "hidden",
  "version",
  "write_id",
  "tenant_id",
  "trashed_at",
  "announced_version",
  "review",
  "translation_of",
  "content_at",
])
