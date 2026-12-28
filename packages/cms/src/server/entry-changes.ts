import { createError, revalidateTag, useLogger, type HamurEvent, type StandardSchemaV1 } from "hamur/server"
import { clearMemo } from "hamur/server/internal"
import { placeText } from "../body.ts"
import {
  changed,
  createEntry,
  deleteEntry,
  dropEdit,
  entryState,
  entryVersion,
  publishEntry,
  refuseEnd,
  rescheduleEntry,
  restoreEntry,
  reviewEntry,
  trashEntry,
  unpublishEntry,
  updateEntry,
  type EntryEdit,
  type NewEntry,
  type Writer,
} from "./publish.ts"
import { listCollections, type SiteCollection } from "./collections.ts"
import { collectionTag } from "./cache-tags.ts"
import { jsonSchema } from "./json-schema.ts"
import { pagesFor } from "./locales.ts"
import { same } from "./mixed.ts"
import { isSingleton, SINGLETON_ID } from "./singletons.ts"
import { allow, allows, type CmsAction } from "./admin/access.ts"
import { isForm } from "../form.ts"
import type { SentTyping } from "./typing.ts"
import { filesOf, readEntry, type AdminEntry } from "./admin/entries.ts"
import { refuseHeld } from "./admin/holds.ts"
import { revisionEdit } from "./admin/history.ts"
import { tellReview } from "./admin/review.ts"
import type { AdminCollection, AdminDeps } from "./admin/types.ts"
import { bad, isObject, shown, versionOf, type Body } from "./admin/write.ts"

/** The fields `@hamur/content` gives every page entry, set or not. */
const PAGE_FIELDS = ["title", "description", "seo", "navigation", "draft"]

/** The texts `Date` reads the same on every server: an ISO date alone, which is UTC, and a time with its offset. */
const ZONED = /^\d{4}(?:-\d\d){0,2}$|:\d\d(?:\.\d+)?\s*(?:Z|[+-]\d\d:?\d\d)$/i

/** Whether the month of an ISO date has its day: `Date` reads February 30 as March 2. */
function isDay(text: string): boolean {
  const [, year, month, day] = /^(\d{4})-(\d\d)-(\d\d)/.exec(text) ?? []
  return day === undefined || Number(day) <= new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate()
}

function dateOf(body: Body, key: "at" | "until"): Date | null | undefined {
  const value = body[key]
  if (value === undefined || (value === null && key === "until")) return value as null | undefined
  const date = typeof value === "string" ? new Date(value) : undefined
  if (!date || Number.isNaN(date.getTime()) || !isDay(value as string))
    throw bad(`${key} must be an ISO date (got ${shown(value)})`)
  if (!ZONED.test(value as string))
    throw bad(`${key} must end in its offset, such as "2026-03-29T09:00:00Z" (got ${shown(value)})`)
  return date
}

/** The most characters of the note an entry is sent back with. */
const NOTE_MAX = 2000

/** What `POST …/review` asks: a review, or the changes an editor wants. */
function reviewOf({ review, note }: Body): { review: "requested" } | { review: "changes"; note: string } {
  if (review === "requested") return { review }
  if (review !== "changes") throw bad(`review must be "requested" or "changes" (got ${shown(review)})`)
  const text = typeof note === "string" ? note.trim() : ""
  if (text === "" || text.length > NOTE_MAX || text.includes("\0") || !text.isWellFormed())
    throw bad(`note must be a text of 1 to ${NOTE_MAX} characters that says what to change`)
  return { review, note: text }
}

function optionalText(body: Body, key: "id" | "locale" | "translationOf"): string | undefined {
  const value = body[key]
  if (value === undefined) return undefined
  if (typeof value !== "string" || value === "") throw bad(`${key} must be a string (got ${shown(value)})`)
  return value
}

function pathOf(body: Body): string | null | undefined {
  const { path } = body
  if (path === undefined || path === null) return path
  if (typeof path !== "string" || !path.startsWith("/")) throw bad(`path must start with "/" (got ${shown(path)})`)
  return path
}

function dataOf(body: Body, required: boolean): Record<string, unknown> | undefined {
  if (body.data === undefined && !required) return undefined
  if (!isObject(body.data)) throw bad(`data must be an object (got ${shown(body.data)})`)
  return body.data
}

async function newEntry(
  body: Body,
  { db, tenant, app }: Writer,
  collection: string,
): Promise<NewEntry & { id: string }> {
  const id =
    optionalText(body, "id") ?? ((await isSingleton(db, tenant, collection, app)) ? SINGLETON_ID : crypto.randomUUID())
  const locale = optionalText(body, "locale")
  const translationOf = optionalText(body, "translationOf")
  const path = pathOf(body)
  return {
    data: dataOf(body, true)!,
    id,
    ...(locale === undefined ? {} : { locale }),
    ...(translationOf === undefined ? {} : { translationOf }),
    ...(path === undefined ? {} : { path }),
    ...(body.body === undefined ? {} : { body: body.body }),
  }
}

function entryEdit(body: Body): EntryEdit {
  const data = dataOf(body, false)
  const path = pathOf(body)
  return {
    version: versionOf(body),
    ...(data === undefined ? {} : { data }),
    ...(path === undefined ? {} : { path }),
    ...(body.body === undefined ? {} : { body: body.body }),
  }
}

const keyOf = (segment: PropertyKey | StandardSchemaV1.PathSegment) => {
  const key = typeof segment === "object" ? segment.key : segment
  return typeof key === "symbol" ? String(key) : key
}

/** A collection the request writes to, what its `data` must pass, whether files are under its rows and whether the site made it. */
interface Edited {
  name: string
  type: "page" | "data"
  schema: StandardSchemaV1 | undefined
  form: AdminCollection["schema"]
  mixed: boolean
  made: boolean
}

/** The collection `name` of the request's site, one of `content.config.ts` first. */
function editedOf(deps: AdminDeps, made: readonly SiteCollection[], name: string): Edited | undefined {
  const own = deps.admin.collections.find((collection) => collection.name === name)
  if (own)
    return {
      name,
      type: own.type,
      schema: deps.schemas[name],
      form: own.schema,
      mixed: deps.mixed?.collections.includes(name) ?? false,
      made: false,
    }
  const found = made.find((collection) => collection.name === name)
  return (
    found && {
      name,
      type: found.type,
      schema: jsonSchema(found.schema),
      form: found.schema,
      mixed: false,
      made: true,
    }
  )
}

/**
 * The `data` of a save its schema checks: what is sent, or what the entry keeps when none is, against the schema a site has changed since.
 * The editor of a merged entry sends the page fields of the file back as they are, which a closed schema need not name.
 */
async function savedData(
  { form, mixed, made }: Edited,
  data: Record<string, unknown> | undefined,
  read: () => Promise<Pick<AdminEntry, "entry"> | undefined>,
): Promise<Record<string, unknown> | undefined> {
  if (data === undefined) return made ? (await read())?.entry.data : undefined
  if (!mixed || form.additionalProperties !== false) return data
  const named = isObject(form.properties) ? form.properties : {}
  const kept = (await read())?.entry.data ?? {}
  const isKept = (field: string) =>
    PAGE_FIELDS.includes(field) && !Object.hasOwn(named, field) && same(data[field], kept[field])
  return Object.fromEntries(Object.entries(data).filter(([field]) => !isKept(field)))
}

/** Throws the 422 of `data` the collection's schema refuses, with every issue. */
async function refuseData(edited: Edited, id: string, data: Record<string, unknown> | undefined): Promise<void> {
  const { schema, name: collection } = edited
  if (data === undefined || !schema) return
  const result = await schema["~standard"].validate(data)
  if (!result.issues) return
  const issues = result.issues.map(({ message, path }) => ({ message, path: (path ?? []).map(keyOf) }))
  const first = issues[0]
  const issue = first
    ? `${first.path.length ? `${placeText(first.path)}: ` : ""}${first.message}`
    : "data does not pass the schema"
  throw createError({ status: 422, message: `${collection}/${id}: ${issue}`, data: { issues } })
}

export const noEntryText = (collection: string, id: string) =>
  `no entry ${JSON.stringify(id)} in collection ${JSON.stringify(collection)} on this site`

/**
 * `allow` of a change of an entry, and the version the write is guarded by. A version the entry did not have before the check is
 * the 409, so what the write changes is what the check read: a write in between moves the version, and no version comes back. The check
 * reads the entry after that version, never as an earlier check of the request kept it.
 */
async function allowChange(
  event: HamurEvent,
  { db, tenant }: Writer,
  action: CmsAction,
  entry: { collection: string; id: string },
  body: Body,
): Promise<number> {
  const before = await entryVersion(db, tenant, entry.collection, entry.id)
  clearMemo(event)
  await allow(event, tenant, action, entry)
  const version = versionOf(body)
  if (version > before) throw changed(version, before)
  return version
}

/**
 * `allowChange` of a save. One of a scheduled entry changes what visitors will read without another look, so it asks `Cms::schedule`
 * too: what an editor approved is what is published.
 */
async function allowSave(
  event: HamurEvent,
  writer: Writer,
  entry: { collection: string; id: string },
  body: Body,
): Promise<number> {
  const version = await allowChange(event, writer, "Cms::update", entry, body)
  const state = await entryState(writer.db, writer.tenant, entry.collection, entry.id)
  if (state?.status === "scheduled") await allow(event, writer.tenant, "Cms::schedule", entry)
  return version
}

/** A collection of the request's site a member changes the entries of. */
export interface OpenCollection {
  event: HamurEvent
  deps: AdminDeps
  edited: Edited
  writer: Writer
}

/** The collection `name` as `user`, a member of the request's site, writes it; throws the refusal of `Cms::read`, then the 404 of a name the site does not have. */
export async function openCollection(
  event: HamurEvent,
  deps: AdminDeps,
  user: string,
  name: string,
  made?: readonly SiteCollection[],
): Promise<OpenCollection> {
  const [db, tenant, { mixed }] = [deps.db(), deps.tenant(event), deps]
  await allow(event, tenant, "Cms::read")
  const edited = editedOf(deps, made ?? (await listCollections(db, tenant, deps.appCollections)), name)
  if (!edited) throw createError({ status: 404, message: `no collection ${JSON.stringify(name)} on this site` })
  if (edited.made && isForm(edited.form))
    throw createError({ status: 409, message: `${name} is a form; its messages are no entries` })
  const writer: Writer = {
    db,
    tenant,
    user,
    now: new Date(),
    app: deps.appCollections,
    ...(deps.blocks ? { blocks: deps.blocks } : {}),
    form: () => edited.form,
    ...(deps.announce ? { announce: deps.announce } : {}),
    ...(deps.limits ? { limits: deps.limits } : {}),
    ...(deps.locales ? { locales: deps.locales } : {}),
    pageIn: async (path, locale) => (await pagesFor(event, deps.locales, deps.admin.baseURL).at(path, locale))?.path,
    ...(mixed
      ? {
          mixed: {
            maxRows: mixed.maxRows,
            files: async (collection) => (mixed.collections.includes(collection) ? mixed.files(collection) : undefined),
          },
        }
      : {}),
  }
  return { event, deps, edited, writer }
}

/** The answer of a write once what this process keeps of the collection is expired; a tag that cannot be is left to the announce. */
async function written<T>({ tenant }: Writer, collection: string, write: Promise<T>): Promise<T> {
  const result = await write
  try {
    await revalidateTag(collectionTag(tenant, collection), { mode: "expire" })
  } catch (error) {
    useLogger()
      .child({ name: "cms" })
      .error(error, `cms: ${collection} of ${tenant} was written but not revalidated; its announce tries again`)
  }
  return result
}

/**
 * The changes of an entry, the same for the admin, the write API and `cmsEntry`: each asks its action, checks the `body` sent against the
 * version and the schema, writes one batch and answers it, or throws the refusal. What this process reads after it sees the write.
 */
export const entryChanges = {
  async create({ event, deps, edited, writer }: OpenCollection, body: Body) {
    const collection = edited.name
    await allow(event, writer.tenant, "Cms::create", { collection })
    const entry = await newEntry(body, writer, collection)
    if (entry.translationOf !== undefined && writer.locales) {
      const { db, tenant } = writer
      const source = { collection, id: entry.translationOf }
      if (!(await readEntry(db, tenant, collection, source.id, await filesOf(deps, collection))))
        throw createError({ status: 404, message: noEntryText(collection, source.id) })
      await allow(event, tenant, "Cms::readDrafts", source)
    }
    await refuseData(edited, entry.id, entry.data)
    return written(writer, collection, createEntry(writer, collection, entry))
  },
  async update({ event, deps, edited, writer }: OpenCollection, id: string, body: Body, typing?: SentTyping) {
    const collection = edited.name
    await allowSave(event, writer, { collection, id }, body)
    const edit = { ...entryEdit(body), ...(typing ? { typing } : {}) }
    const read = async () => readEntry(writer.db, writer.tenant, collection, id, await filesOf(deps, collection))
    await refuseHeld({ tenant: writer.tenant, collection, id }, writer.user, edit, read)
    await refuseData(edited, id, await savedData(edited, edit.data, read))
    return written(writer, collection, updateEntry(writer, collection, id, edit))
  },
  async trash({ event, edited: { name: collection }, writer }: OpenCollection, id: string, body: Body) {
    const version = await allowChange(event, writer, "Cms::trash", { collection, id }, body)
    return written(writer, collection, trashEntry(writer, collection, id, { version }))
  },
  async restore({ event, edited: { name: collection }, writer }: OpenCollection, id: string, body: Body) {
    const version = await allowChange(event, writer, "Cms::restore", { collection, id }, body)
    return written(writer, collection, restoreEntry(writer, collection, id, { version }))
  },
  /** A save of the content a revision of the entry holds. */
  async restoreRevision({ event, deps, edited, writer }: OpenCollection, id: string, body: Body) {
    const entry = { tenant: writer.tenant, collection: edited.name, id }
    const version = await allowSave(event, writer, { collection: edited.name, id }, body)
    const files = await filesOf(deps, edited.name)
    const edit = await revisionEdit(writer.db, { ...entry, file: files?.find((file) => file.id === id) }, body.revision)
    const read = () => readEntry(writer.db, writer.tenant, edited.name, id, files)
    await refuseHeld(entry, writer.user, { ...edit, version }, read)
    await refuseData(edited, id, await savedData(edited, edit.data, read))
    return written(writer, edited.name, updateEntry(writer, edited.name, id, { ...edit, version }))
  },
  /** The edit of a file entry, so the file is read again. */
  async dropEdit({ event, edited: { name: collection }, writer }: OpenCollection, id: string, body: Body) {
    const version = await allowChange(event, writer, "Cms::trash", { collection, id }, body)
    await written(writer, collection, dropEdit(writer, collection, id, { version }))
    return { id }
  },
  /** An entry in the trash for good. */
  async purge({ event, edited: { name: collection }, writer }: OpenCollection, id: string, body: Body) {
    const version = await allowChange(event, writer, "Cms::delete", { collection, id }, body)
    await written(writer, collection, deleteEntry(writer, collection, id, { version }))
    return { id }
  },
  /** A publish or a schedule; of an entry that waits for a review it is the approval of the version it names. */
  async publish({ event, deps, edited: { name: collection }, writer }: OpenCollection, id: string, body: Body) {
    const at = dateOf(body, "at")
    const now = writer.now!
    const asked = at && at > now ? "Cms::schedule" : "Cms::publish"
    const version = await allowChange(event, writer, asked, { collection, id }, body)
    const until = dateOf(body, "until")
    if (until) refuseEnd(until, at ?? now, now)
    const approves = (await entryState(writer.db, writer.tenant, collection, id))?.review === "requested"
    const result = await written(
      writer,
      collection,
      publishEntry(writer, collection, id, {
        version,
        approves,
        ...(at ? { at } : {}),
        ...(until === undefined ? {} : { until }),
      }),
    )
    if (approves)
      await tellReview(
        event,
        deps,
        writer.user!,
        { tenant: writer.tenant, collection, id },
        { kind: "approved", version: result.version, publishAt: result.status === "scheduled" ? at! : undefined },
      )
    return result
  },
  /** New dates of a scheduled or published entry. */
  async schedule({ event, edited: { name: collection }, writer }: OpenCollection, id: string, body: Body) {
    const version = await allowChange(event, writer, "Cms::schedule", { collection, id }, body)
    const at = dateOf(body, "at")
    const until = dateOf(body, "until")
    if (!at && until === undefined) throw bad("at or until must be sent: the date to move")
    const may = (action: CmsAction) => allows(event, writer.tenant, action, { collection, id })
    const [publish, unpublish] =
      until === undefined ? [true, true] : await Promise.all([may("Cms::publish"), may("Cms::unpublish")])
    // the write is judged at its own time, not at that of the request: an end may have passed since
    const { now: _opened, ...current } = writer
    return written(
      writer,
      collection,
      rescheduleEntry(current, collection, id, {
        version,
        may: { publish, unpublish },
        ...(at ? { at } : {}),
        ...(until === undefined ? {} : { until }),
      }),
    )
  },
  /** A draft that waits for an editor, or one an editor sends back. */
  async review({ event, deps, edited: { name: collection }, writer }: OpenCollection, id: string, body: Body) {
    const asked = reviewOf(body)
    const action = asked.review === "requested" ? "Cms::update" : "Cms::publish"
    const version = await allowChange(event, writer, action, { collection, id }, body)
    const result = await reviewEntry(writer, collection, id, { version, ...asked })
    await tellReview(
      event,
      deps,
      writer.user!,
      { tenant: writer.tenant, collection, id },
      {
        kind: asked.review,
        version: result.version,
        ...(asked.review === "changes" ? { note: asked.note } : {}),
      },
    )
    return result
  },
  async unpublish({ event, edited: { name: collection }, writer }: OpenCollection, id: string, body: Body) {
    const version = await allowChange(event, writer, "Cms::unpublish", { collection, id }, body)
    return written(writer, collection, unpublishEntry(writer, collection, id, { version }))
  },
}

/** The `POST` actions on an entry the admin and the write API share. */
export const ENTRY_ACTIONS = ["publish", "unpublish", "schedule", "review", "restore"] as const

export type EntryAction = (typeof ENTRY_ACTIONS)[number]
