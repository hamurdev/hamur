import { useLogger } from "hamur/server"
import { DiagnosticError } from "hamur/server/internal"
import { createHash, randomUUID } from "node:crypto"
import { openAsBlob } from "node:fs"
import { mkdir, open, readdir, readFile, rename, rm, stat, writeFile, type FileHandle } from "node:fs/promises"
import { dirname, join, resolve, sep } from "node:path"
import {
  invalidPathname,
  invalidUpload,
  presignUnavailable,
  uploadNotFound,
  type OpenDriver,
} from "../runtime/driver.ts"
import type { BlobDriver, BlobListItem, BlobObject, BlobUploadedPart, BlobWrite, ResolvedBlobDriver } from "../types.ts"
import { HAMUR_E5214 } from "../diagnostics/HAMUR_E5214.ts"
import { writeWhole } from "./write-whole.ts"

interface Meta {
  /** The name of the object file this metadata describes; an object file is never written again after it is named. */
  id: string
  contentType: string
  size: number
  etag: string
  uploadedAt: string
  customMetadata: Record<string, string>
}

/** What `<base>/multipart/<uploadId>/upload.json` holds: what `complete` writes, and the pathname the upload is for. */
interface UploadRecord extends BlobWrite {
  pathname: string
}

const META = ".json"
const UPLOAD_ID = /^[0-9a-f]{32}$/
/** An upload folder this old is dropped at the next `create`. */
const STALE_UPLOAD_MS = 24 * 60 * 60 * 1000
/** An encoded segment longer than this would push a file name past the 255 bytes of common file systems. */
const MAX_SEGMENT = 200
const CHUNK = 64 * 1024
/** How many metadata files `list` reads at once, and how many folders at most. */
const FILE_READS = 16
const FOLDER_READS = 256

const encodeSegment = (segment: string) => encodeURIComponent(segment).replace(/\./g, "%2E").replace(/\*/g, "%2A")

const isMissing = (error: unknown) => ["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException)?.code ?? "")

/** A folder's name ends in `/`, so it sorts where the pathnames below it do. */
const isFolder = (name: string) => name.endsWith("/")

const toCursor = (name: string) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(name)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "")

function fromCursor(cursor: string): string {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      Uint8Array.from(atob(cursor.replace(/-/g, "+").replace(/_/g, "/")), (char) => char.charCodeAt(0)),
    )
  } catch {
    throw new DiagnosticError(HAMUR_E5214, { cursor: JSON.stringify(cursor) })
  }
}

/** The ETag of `put`: the size in hex and the first 16 hex of the SHA-256. */
const etagOf = (size: number, hash: ReturnType<typeof createHash>) =>
  `"${size.toString(16)}-${hash.digest("hex").slice(0, 16)}"`

const objectOf = (pathname: string, meta: Meta): BlobObject => ({
  pathname,
  contentType: meta.contentType,
  size: meta.size,
  etag: meta.etag,
  uploadedAt: new Date(meta.uploadedAt),
  customMetadata: meta.customMetadata,
})

function sourceFile(handle: FileHandle) {
  let closing: Promise<void> | undefined
  const close = () => (closing ??= handle.close())
  return {
    close,
    async read(length: number, position: number | null) {
      try {
        const { bytesRead, buffer } = await handle.read(new Uint8Array(length), 0, length, position)
        return buffer.subarray(0, bytesRead)
      } catch (error) {
        await close().catch(() => {})
        throw error
      }
    },
  }
}

/** The bytes `[start, end]` of an open file as a stream. */
function streamOf(handle: FileHandle, start: number, end: number): ReadableStream<Uint8Array> {
  const source = sourceFile(handle)
  let position = start
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const length = Math.min(CHUNK, end + 1 - position)
      const chunk = length > 0 ? await source.read(length, position) : undefined
      if (!chunk?.length) {
        await source.close()
        return controller.close()
      }
      position += chunk.length
      controller.enqueue(chunk)
    },
    cancel: source.close,
  })
}

/**
 * The metadata of a pathname at `<base>/meta/<pathname>.json` names its object file
 * `<base>/objects/<pathname>.<id>.data`, each segment percent-encoded with `.` too. A put streams the bytes to a temporary
 * file, renames it to a new id, then renames a temporary metadata file over the old one, and only then removes the object
 * file the old metadata named: a reader sees the old pair or the new pair, never a mix, and an object file it opened keeps
 * its bytes. Commits to one pathname run one at a time in the process, so a put that loses a race removes nothing it
 * should keep and leaves nothing behind; processes sharing one `base` can still leave an unread object file.
 */
export const openFsDriver: OpenDriver<Extract<ResolvedBlobDriver, { driver: "fs" }>> = (config) => {
  const base = resolve(config.base)
  const objects = join(base, "objects")
  const metas = join(base, "meta")
  const temp = join(base, "tmp")
  const fileIn = (root: string, pathname: string, suffix: string) => {
    const segments = pathname.split("/").map(encodeSegment)
    if (segments.some((segment) => segment.length > MAX_SEGMENT)) throw invalidPathname(pathname)
    const file = `${join(root, ...segments)}${suffix}`
    if (!file.startsWith(root + sep)) throw invalidPathname(pathname)
    return file
  }
  const objectFile = (pathname: string, id: string) => fileIn(objects, pathname, `.${id}.data`)
  const metaFile = (pathname: string) => fileIn(metas, pathname, META)

  async function readMeta(pathname: string): Promise<Meta | undefined> {
    try {
      return JSON.parse(await readFile(metaFile(pathname), "utf8")) as Meta
    } catch (error) {
      if (isMissing(error)) return undefined
      throw error
    }
  }

  async function acquire<T>(
    pathname: string,
    read: (file: string, meta: Meta) => Promise<T | undefined>,
    exhausted?: T,
  ): Promise<T | undefined> {
    for (let tries = 0; tries < 3; tries++) {
      const meta = await readMeta(pathname)
      if (!meta) return undefined
      try {
        const value = await read(objectFile(pathname, meta.id), meta)
        if (value !== undefined) return value
      } catch (error) {
        if (!isMissing(error)) throw error
      }
    }
    return exhausted
  }

  const retired = join(base, "retired")

  async function remove(file: string, recursive = false) {
    try {
      await rm(file, { recursive, force: true })
    } catch (error) {
      useLogger().child({ name: "blob" }).warn(`The file store could not remove ${file}`)
      throw error
    }
  }

  // Write the intent before publishing the replacement or removing metadata. Another process can already see it.
  async function retire(pathname: string, previous: Meta | undefined, publish: () => Promise<void>) {
    if (!previous) return publish()
    if (!UPLOAD_ID.test(previous.id)) throw invalidPathname(pathname)
    const marker = join(retired, previous.id)
    await withTemp(async (file) => {
      await writeFile(file, pathname)
      await moveInto(file, marker)
    })
    await publish()
    await collect(previous.id)
  }

  async function collect(id: string) {
    const marker = join(retired, id)
    let pathname: string
    try {
      pathname = await readFile(marker, "utf8")
      if ((await readMeta(pathname))?.id === id) return
    } catch (error) {
      if (!isMissing(error))
        useLogger().child({ name: "blob" }).warn(`The file store could not read the pending removal at ${marker}`)
      return
    }
    try {
      await remove(objectFile(pathname, id))
      await remove(marker)
    } catch {
      // The marker keeps the work for the next run.
    }
  }

  async function retryRemovals() {
    let ids: string[]
    try {
      ids = await readdir(retired)
    } catch (error) {
      if (!isMissing(error)) useLogger().child({ name: "blob" }).warn(`The file store could not read ${retired}`)
      return
    }
    for (const id of ids) {
      if (UPLOAD_ID.test(id)) await collect(id)
      else if (id.startsWith("upload-") && UPLOAD_ID.test(id.slice(7)))
        await remove(join(retired, id), true).catch(() => {})
    }
  }

  /** What the metadata folder of `folder` ("" or ending in `/`) holds and `wanted` lets through, in pathname order. */
  async function namesIn(folder: string, wanted: (name: string) => boolean): Promise<string[]> {
    let files: string[]
    try {
      files = await readdir(join(metas, ...folder.split("/").map(encodeSegment)))
    } catch (error) {
      if (isMissing(error) || (error as NodeJS.ErrnoException).code === "ENAMETOOLONG") return []
      throw error
    }
    const names: string[] = []
    for (const file of files) {
      const isFile = file.endsWith(META)
      let segment: string
      try {
        segment = decodeURIComponent(isFile ? file.slice(0, -META.length) : file)
      } catch {
        continue
      }
      if (!segment || segment.includes("/")) continue
      const name = folder + segment + (isFile ? "" : "/")
      if (wanted(name)) names.push(name)
    }
    return names.sort().filter((name, at) => name !== names[at - 1])
  }

  /**
   * The first `count` pathnames at or below `names`, those after `after`. Folders are read side by side, twice as many
   * each time, so a page reads few it does not need.
   */
  async function pathnames(names: string[], count: number, after = ""): Promise<string[]> {
    const wanted = (name: string) => name > after || (isFolder(name) && after.startsWith(name))
    const found: string[] = []
    const waiting = names.filter(wanted).reverse()
    for (let width = 1; waiting.length > 0 && found.length < count; width = Math.min(width * 2, FOLDER_READS)) {
      const batch: string[] = []
      let folders = 0
      while (waiting.length > 0 && folders < width && found.length + batch.length - folders < count) {
        const name = waiting.pop()!
        batch.push(name)
        if (isFolder(name)) folders++
      }
      const read = await Promise.all(batch.map((name) => (isFolder(name) ? namesIn(name, wanted) : [name])))
      const next = read.flat()
      const firstFolder = next.findIndex(isFolder)
      const files = firstFolder === -1 ? next.length : firstFolder
      for (let at = 0; at < files && found.length < count; at++) found.push(next[at]!)
      for (let at = next.length - 1; at >= files; at--) waiting.push(next[at]!)
    }
    return found
  }

  /** The first `count` of `names` without the folders that hold no file: a delete leaves its folders behind. */
  async function filled(names: string[], count: number): Promise<string[]> {
    const found: string[] = []
    let width = Math.min(count, FOLDER_READS)
    for (let at = 0; at < names.length && found.length < count; width = Math.min(width * 2, FOLDER_READS)) {
      const batch = names.slice(at, (at += width))
      const held = await Promise.all(
        batch.map(async (name) => !isFolder(name) || (await pathnames([name], 1)).length > 0),
      )
      found.push(...batch.filter((_, index) => held[index]))
    }
    return found.slice(0, count)
  }

  /** Whether `folder` is on disk as it is spelled: a file system that ignores case also opens it under other names. */
  async function isSpelled(folder: string): Promise<boolean> {
    const ignoresCase = await stat(join(base, "META")).then(
      () => true,
      () => false,
    )
    if (!ignoresCase) return true
    for (let end = folder.indexOf("/"); end !== -1; end = folder.indexOf("/", end + 1)) {
      const name = folder.slice(0, end + 1)
      const parent = folder.slice(0, folder.lastIndexOf("/", end - 1) + 1)
      if ((await namesIn(parent, (found) => found === name)).length === 0) return false
    }
    return true
  }

  async function withTemp(publish: (file: string) => Promise<void>): Promise<void> {
    await mkdir(temp, { recursive: true })
    const file = join(temp, randomUUID())
    try {
      await publish(file)
    } catch (error) {
      await remove(file).catch(() => {})
      throw error
    }
  }

  const commits = new Map<string, Promise<void>>()

  /** Runs the commits of one metadata file one after another, so each removes the object file the one before it named. */
  async function commit(metaPath: string, step: () => Promise<void>): Promise<void> {
    const before = commits.get(metaPath) ?? Promise.resolve()
    const done = before.then(step)
    const settled = done.catch(() => {})
    commits.set(metaPath, settled)
    try {
      await done
    } finally {
      if (commits.get(metaPath) === settled) commits.delete(metaPath)
    }
  }

  async function moveInto(from: string, to: string): Promise<void> {
    await mkdir(dirname(to), { recursive: true })
    await rename(from, to)
  }

  const uploads = join(base, "multipart")

  /** The folder of an upload held for `pathname`; any other id, or one held for another pathname, is not found. */
  async function uploadFolder(pathname: string, uploadId: string): Promise<{ folder: string; record: UploadRecord }> {
    if (!UPLOAD_ID.test(uploadId)) throw uploadNotFound()
    const folder = join(uploads, uploadId)
    let record: UploadRecord
    try {
      record = JSON.parse(await readFile(join(folder, "upload.json"), "utf8")) as UploadRecord
    } catch (error) {
      if (isMissing(error)) throw uploadNotFound()
      throw error
    }
    if (record.pathname !== pathname) throw uploadNotFound()
    return { folder, record }
  }

  async function dropStaleUploads(): Promise<void> {
    let names: string[]
    try {
      names = await readdir(uploads)
    } catch (error) {
      if (isMissing(error)) return
      throw error
    }
    const before = Date.now() - STALE_UPLOAD_MS
    for (const name of names) {
      const folder = join(uploads, name)
      const changed = await stat(folder).then(
        (info) => info.mtimeMs,
        () => undefined,
      )
      if (changed !== undefined && changed < before) await remove(folder, true)
    }
  }

  /** The listed part files one after another, each hashed as it is read; a missing part, or one whose ETag is not the listed one, fails the stream. */
  function joinedParts(folder: string, parts: BlobUploadedPart[]): ReadableStream<Uint8Array> {
    let at = 0
    let current:
      | { source: ReturnType<typeof sourceFile>; hash: ReturnType<typeof createHash>; size: number; etag: string }
      | undefined
    return new ReadableStream<Uint8Array>({
      async pull(controller) {
        while (true) {
          if (!current) {
            const part = parts[at++]
            if (!part) return controller.close()
            let handle: FileHandle
            try {
              handle = await open(join(folder, String(part.partNumber)), "r")
            } catch (error) {
              if (isMissing(error)) throw invalidUpload()
              throw error
            }
            current = { source: sourceFile(handle), hash: createHash("sha256"), size: 0, etag: part.etag }
          }
          const chunk = await current.source.read(CHUNK, null)
          if (chunk.length > 0) {
            current.hash.update(chunk)
            current.size += chunk.length
            return controller.enqueue(chunk)
          }
          await current.source.close()
          const matches = etagOf(current.size, current.hash) === current.etag
          current = undefined
          if (!matches) throw invalidUpload()
        }
      },
      async cancel() {
        await current?.source.close()
      },
    })
  }

  const driver: BlobDriver = {
    name: "fs",
    async put(pathname, body, write) {
      await retryRemovals()
      const metaPath = metaFile(pathname)
      const id = randomUUID().replace(/-/g, "")
      const target = objectFile(pathname, id)
      const hash = createHash("sha256")
      let size = 0
      await withTemp(async (file) => {
        const handle = await open(file, "w")
        try {
          const stream =
            body instanceof Uint8Array
              ? new Blob([body as Uint8Array<ArrayBuffer>]).stream()
              : body instanceof Blob
                ? body.stream()
                : body
          for await (const chunk of stream as ReadableStream<Uint8Array>) {
            hash.update(chunk)
            size += chunk.length
            await writeWhole(handle, chunk)
          }
        } finally {
          await handle.close()
        }
        await moveInto(file, target)
      })
      const meta: Meta = {
        id,
        contentType: write.contentType,
        size,
        etag: etagOf(size, hash),
        uploadedAt: new Date().toISOString(),
        customMetadata: write.customMetadata,
      }
      await commit(metaPath, async () => {
        try {
          const previous = await readMeta(pathname)
          await retire(pathname, previous, () =>
            withTemp(async (file) => {
              await writeFile(file, JSON.stringify(meta))
              await moveInto(file, metaPath)
            }),
          )
        } catch (error) {
          await remove(target).catch(() => {})
          throw error
        }
      })
      return objectOf(pathname, meta)
    },
    get(pathname) {
      return acquire<Blob>(pathname, async (file, meta) => {
        if (typeof Bun === "undefined") return openAsBlob(file, { type: meta.contentType })
        const blob = Bun.file(file, { type: meta.contentType })
        return (await blob.exists()) ? blob : undefined
      })
    },
    async head(pathname) {
      const meta = await readMeta(pathname)
      return meta && objectOf(pathname, meta)
    },
    async list({ prefix, limit, cursor, folded }) {
      await retryRemovals()
      const after = cursor === undefined ? "" : fromCursor(cursor)
      const folder = prefix.slice(0, prefix.lastIndexOf("/") + 1)
      const [names, spelled] = await Promise.all([
        namesIn(folder, (name) => name.startsWith(prefix) && (!folded || name > after)),
        folder === "" || isSpelled(folder),
      ])
      const found = !spelled ? [] : folded ? await filled(names, limit + 1) : await pathnames(names, limit + 1, after)
      const items = found.slice(0, limit)
      const hasMore = found.length > limit
      const files = items.filter((name) => !isFolder(name))
      const blobs: BlobListItem[] = []
      for (let at = 0; at < files.length; at += FILE_READS) {
        const batch = files.slice(at, at + FILE_READS)
        for (const [index, meta] of (await Promise.all(batch.map(readMeta))).entries())
          if (meta)
            blobs.push({
              pathname: batch[index]!,
              size: meta.size,
              etag: meta.etag,
              uploadedAt: new Date(meta.uploadedAt),
            })
      }
      return {
        blobs,
        hasMore,
        ...(hasMore ? { cursor: toCursor(items.at(-1)!) } : {}),
        ...(folded ? { folders: items.filter(isFolder) } : {}),
      }
    },
    async delete(paths) {
      await retryRemovals()
      for (const pathname of paths)
        await commit(metaFile(pathname), async () => {
          const meta = await readMeta(pathname)
          if (meta) await retire(pathname, meta, () => remove(metaFile(pathname)))
        })
    },
    open(pathname, etag, range) {
      return acquire<ReadableStream<Uint8Array> | "changed">(
        pathname,
        async (file, meta) => {
          if (meta.etag !== etag) return "changed"
          return streamOf(await open(file, "r"), range?.start ?? 0, range?.end ?? meta.size - 1)
        },
        "changed",
      )
    },
    async presign() {
      throw presignUnavailable("fs")
    },
    multipart: {
      async create(pathname, write) {
        fileIn(objects, pathname, "")
        await dropStaleUploads()
        const uploadId = randomUUID().replace(/-/g, "")
        const folder = join(uploads, uploadId)
        await mkdir(folder, { recursive: true })
        const record: UploadRecord = { pathname, ...write }
        try {
          await writeFile(join(folder, "upload.json"), JSON.stringify(record))
        } catch (error) {
          await remove(folder, true).catch(() => {})
          throw error
        }
        return uploadId
      },
      async uploadPart(pathname, uploadId, partNumber, body) {
        const { folder } = await uploadFolder(pathname, uploadId)
        await withTemp(async (file) => {
          await writeFile(file, body)
          await rename(file, join(folder, String(partNumber)))
        })
        return etagOf(body.length, createHash("sha256").update(body))
      },
      async complete(pathname, uploadId, parts) {
        const { folder, record } = await uploadFolder(pathname, uploadId)
        const stored = await driver.put(pathname, joinedParts(folder, parts), {
          contentType: record.contentType,
          customMetadata: record.customMetadata,
        })
        // An upload is complete even if the folder has to wait for the stale upload sweep.
        const done = join(retired, "upload-" + uploadId)
        try {
          await moveInto(folder, done)
          await remove(done, true).catch(() => {})
        } catch {
          await remove(folder, true).catch(() => {})
        }
        return stored
      },
      async abort(pathname, uploadId) {
        const found = await uploadFolder(pathname, uploadId).catch(() => undefined)
        if (found) await remove(found.folder, true)
      },
    },
  }
  return driver
}

export default openFsDriver
