import type { HamurEvent } from "hamur/server"
import { disableIdleTimeout, encodeWebp, readImageMeta } from "hamur/server/internal"
import { belowAlias, compileDomain, matchesDomain } from "../domains.ts"
import type { ImageBlobStore, ImageEndpointOptions, ImageRuntimeOptions, ImageSources } from "../types.ts"
import {
  isRefusal,
  parseImagePath,
  refuse,
  type ImageRefusal,
  type ImageRequest,
  type OutputExtension,
} from "./parse.ts"
import { fetchRemote, type RemoteEnvironment } from "./remote.ts"
import { ASSETS_DIR, IMAGE_ROUTE } from "../runtime/source.ts"

export interface SourceSize {
  width: number
  height: number
}

/** Decodes `bytes`, applies the request and encodes it in the request's output format. */
export type ImageTransform = (
  bytes: Uint8Array<ArrayBuffer>,
  request: ImageRequest,
  source: SourceSize,
  maxPixels: number,
) => Promise<Uint8Array>

export interface ImageCache {
  getItemRaw(key: string): Promise<Uint8Array | undefined>
  setItemRaw(key: string, value: Uint8Array, options: { ttl: number }): Promise<void>
}

export interface EndpointEnvironment {
  options: Pick<ImageRuntimeOptions, "baseURL" | "widths" | "domains" | "alias" | "path" | "assetsDir">
  /** `#hamur/image/sources`; a built server answers only the files it lists. */
  sources: ImageSources
  endpoint: ImageEndpointOptions
  /** The bytes of a file below the source dir (`path` has no leading `/`), `undefined` when there is none. */
  readSource(path: string): Promise<Uint8Array | undefined>
  /** The bytes of an asset URL below `app.baseURL` (`<app.buildAssetsDir>/<name>`), `undefined` when there is none. */
  readAsset(path: string): Promise<Uint8Array | undefined>
  /** What a `src` below `endpoint.blobPrefix` is read from. */
  blob?: ImageBlobStore
  /** The stores of modules, each for the `src` below its own prefix. */
  stores?: ReadonlyArray<{ prefix: string; store: () => ImageBlobStore }>
  cache(): ImageCache | Promise<ImageCache>
  transform?: ImageTransform
  /** Told once when a result cannot be written to the cache; the answer is sent anyway. */
  warn?: (message: string) => void
  /** Every address of a remote host; default `Bun.dns.lookup`. */
  lookup?: RemoteEnvironment["lookup"]
  /** Default `fetch`; called with the checked address in the URL. */
  fetch?: RemoteEnvironment["fetch"]
  /** Milliseconds a remote fetch or blob read may take; default 10 000. */
  sourceTimeout?: number
  /** Milliseconds one address of several may take to answer; default 2 500. */
  remoteConnectTimeout?: number
}

const TYPES: Record<OutputExtension, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" }
const NOT_MADE: Record<string, string> = { gif: "GIF", svg: "SVG", avif: "AVIF", heic: "HEIC", tiff: "TIFF" }
/** The extensions `#hamur/image/sources` lists; a source with another one is not looked up. */
const SOURCE_FILE = /\.(?:png|jpe?g|gif|webp|avif|svg)$/i
const IMMUTABLE = "public, max-age=31536000, immutable"
const PRIVATE = "private, no-store"
/** A copy the browser asks for again each time, so another account of the same browser never gets it: the `304` comes after `allow`. */
const ASKED = "private, no-cache"
const TRANSFORMS = Math.min(4, Math.max(2, navigator.hardwareConcurrency))
const WAITING = 512
const SOURCE_TIMEOUT = 10_000
const REMOTE_CONNECT_TIMEOUT = 2_500
/** How long a remote URL's source ETag is trusted without asking upstream, as long as the default `image.endpoint.maxAge` lets a browser keep it. */
const REMOTE_FRESH = 3_600_000
/** `@hamur/blob`'s pathname limit; the parser's segment checks are its other rules. */
const MAX_BLOB_KEY_BYTES = 1024
/** How long a blob's tag is trusted without asking its store, so a blob put again is served within a minute. */
const BLOB_FRESH = 60_000
/** Seconds a variant is kept, and the tag of a blob whose ETag can renew it. */
const VARIANT_TTL = 86_400

const owned = (bytes: Uint8Array): Uint8Array<ArrayBuffer> =>
  bytes.buffer instanceof ArrayBuffer ? (bytes as Uint8Array<ArrayBuffer>) : new Uint8Array(bytes)

async function sha256(data: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data))
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("")
}

const ascii = (bytes: Uint8Array, start: number, end: number): string =>
  String.fromCharCode(...bytes.subarray(start, end))

/** The container of `bytes` by its magic number; `undefined` for anything else. */
export function sniffImage(bytes: Uint8Array): string | undefined {
  if (bytes[0] === 0x89 && ascii(bytes, 1, 4) === "PNG") return "png"
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg"
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") return "webp"
  if (ascii(bytes, 0, 4) === "GIF8") return "gif"
  if (ascii(bytes, 0, 4) === "II*\0" || ascii(bytes, 0, 4) === "MM\0*") return "tiff"
  if (ascii(bytes, 4, 8) === "ftyp") {
    const brand = ascii(bytes, 8, 12)
    if (brand === "avif" || brand === "avis") return "avif"
    if (["heic", "heix", "heim", "heis", "hevc", "hevx", "mif1", "msf1"].includes(brand)) return "heic"
  }
  const head = new TextDecoder().decode(bytes.subarray(0, 1024)).replace(/^﻿/, "").trimStart()
  if (head.startsWith("<") && /<svg[\s>]/i.test(head)) return "svg"
  return undefined
}

/** Under `hamur dev`: the first of `dirs` that holds `path`, opened as a `BunFile` from segments the parser checked, never a request string. */
export function readFromDirs(dirs: readonly string[]): (path: string) => Promise<Uint8Array | undefined> {
  return async (path) => {
    for (const dir of dirs) {
      const file = Bun.file(`${dir}/${path}`)
      try {
        if (await file.exists()) return await file.bytes()
      } catch {}
    }
    return undefined
  }
}

/** The header of a source the endpoint transforms, or why it does not. */
export function checkSource(bytes: Uint8Array, maxPixels: number): SourceSize | ImageRefusal {
  const kind = sniffImage(bytes)
  if (kind === undefined) return refuse(400, "source is not a JPEG, PNG or WebP image")
  if (Object.hasOwn(NOT_MADE, kind))
    return refuse(400, `source is ${NOT_MADE[kind]}, which this endpoint does not transform; link it directly`)
  let meta: { width: number; height: number; animated?: true }
  try {
    meta = readImageMeta(bytes, kind)
  } catch {
    return refuse(400, "source could not be decoded")
  }
  if (meta.animated)
    return refuse(400, "source is an animated WebP, which this endpoint does not transform; link it directly")
  if (meta.width * meta.height > maxPixels) return refuse(413, "source exceeds image.maxPixels")
  return { width: meta.width, height: meta.height }
}

/** With `Bun.Image`: `rot`, `flip`, `flop`, then the resize, then the encoder of the extension. */
export const transformImage: ImageTransform = (bytes, request, source, maxPixels) => {
  const image = new Bun.Image(bytes, { maxPixels })
  if (request.rot !== undefined) image.rotate(request.rot)
  if (request.flip) image.flip()
  if (request.flop) image.flop()
  if (request.w !== undefined) {
    if (request.fit === "outside" && request.h !== undefined) {
      const turned = request.rot === 90 || request.rot === 270
      const width = turned ? source.height : source.width
      const height = turned ? source.width : source.height
      const scale = Math.max(request.w / width, request.h / height)
      image.resize(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)), {
        fit: "fill",
        withoutEnlargement: true,
      })
    } else if (request.fit === "fill" || request.fit === "inside") {
      image.resize(request.w, request.h, { fit: request.fit, withoutEnlargement: true })
    } else {
      image.resize(request.w, undefined, { withoutEnlargement: true })
    }
  }
  if (request.extension === "jpg") return image.jpeg(request.q === undefined ? {} : { quality: request.q }).bytes()
  if (request.extension === "png") return image.png().bytes()
  return encodeWebp(image, request.q)
}

function refusalOf(error: unknown): ImageRefusal {
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined
  if (code === "ERR_IMAGE_TOO_MANY_PIXELS") return refuse(413, "source exceeds image.maxPixels")
  if (code === "ERR_IMAGE_DECODE_FAILED" || code === "ERR_IMAGE_UNKNOWN_FORMAT")
    return refuse(400, "source could not be decoded")
  if (code === "ERR_IMAGE_ENCODE_FAILED") return refuse(500, "source could not be encoded")
  throw error
}

function matchesTag(header: string | null, etag: string): boolean {
  if (header === null) return false
  return header.split(",").some((part) => {
    const tag = part.trim()
    return tag === "*" || tag === etag || tag === `W/${etag}`
  })
}

const answerText = (refusal: ImageRefusal, head: boolean): Response =>
  new Response(head ? null : refusal.message, {
    status: refusal.status,
    headers: { "content-type": "text/plain; charset=utf-8", "x-content-type-options": "nosniff" },
  })

/** Access has been checked. Reading the source waits until a worker can also transform it. */
interface Source {
  id: string
  external: boolean
  /** A known tag can answer a conditional request or a cache hit before reading the source. */
  tag: string | undefined
  width?: number
  pinned: boolean
  gated?: string | undefined
  /** The tag of the last read when the source is still that version, without reading it. */
  renew?: (() => Promise<string | ImageRefusal | undefined>) | undefined
  read(guarded: boolean): Promise<Fetched | ImageRefusal>
}

interface Variant {
  key: string
  output?: Uint8Array | ImageRefusal
}

interface Fetched {
  bytes: Uint8Array
  tag: string
}

/** What the cache remembers of the last read of a remote or blob source. */
interface Remembered {
  tag: string
  at: number
  etag?: string
}

type BlobHead = Awaited<ReturnType<NonNullable<ImageBlobStore["head"]>>>

function places(free: number) {
  const waiting: Array<() => void> = []
  return {
    get full() {
      return free === 0 && waiting.length >= WAITING
    },
    take() {
      if (free === 0) return new Promise<void>((resume) => waiting.push(resume))
      free--
      return Promise.resolve()
    },
    release() {
      const next = waiting.shift()
      if (next) next()
      else free++
    },
  }
}

/** Throws the refusal of the access rule on the public file at `path`; true when a rule covers it. */
export type SourceAccess = (path: string) => Promise<boolean>

/** The `/_hamur/image/**` answer, or the route of `image.endpoint.path`. Every 200 is bytes this endpoint encoded, never a source's own. An image has the access of its source. */
export function createImageEndpoint(
  env: EndpointEnvironment,
): (request: Request, access?: SourceAccess, event?: HamurEvent) => Promise<Response> {
  const { options, sources, endpoint } = env
  const transform = env.transform ?? transformImage
  const route = options.path ?? IMAGE_ROUTE
  const assetsDir = options.assetsDir ?? ASSETS_DIR
  const prefix = `${options.baseURL}${route}`
  const maxAge = endpoint.maxAge ?? 3600
  const shared = `public, max-age=${maxAge}`
  const kept = `private, max-age=${maxAge}`
  const matchers = options.domains.map(compileDomain)
  const aliases = Object.values(options.alias).map((target) => new URL(target).href)
  const running = new Map<string, { condition: string | null; result: Promise<Variant | ImageRefusal> }>()
  const fetching = new Map<string, Promise<Fetched | ImageRefusal>>()
  const reads = places(8)
  const transforms = places(TRANSFORMS)
  let cacheWarned = false
  function cacheFailed(error: unknown) {
    if (cacheWarned) return
    cacheWarned = true
    env.warn?.(
      `[image] a transformed image could not be cached; each request transforms again: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  const allowed = (url: URL): boolean =>
    url.username === "" &&
    url.password === "" &&
    (matchers.some((matcher) => matchesDomain(matcher, url)) || aliases.some((target) => belowAlias(url.href, target)))
  const timeout = env.sourceTimeout ?? SOURCE_TIMEOUT
  const remote: RemoteEnvironment = {
    allowed,
    lookup: env.lookup ?? (async (hostname) => (await Bun.dns.lookup(hostname)).map((entry) => entry.address)),
    fetch: env.fetch ?? ((url, init) => fetch(url, init)),
    maxBytes: endpoint.maxBytes,
    timeout,
    connectTimeout: env.remoteConnectTimeout ?? REMOTE_CONNECT_TIMEOUT,
  }
  const encoder = new TextEncoder()
  const indexKey = async (href: string) => `image-remote:${(await sha256(encoder.encode(href))).slice(0, 16)}`

  /** Never under `hamur dev`, which reads every source live. */
  async function recall(index: string): Promise<Remembered | undefined> {
    if (endpoint.dev) return undefined
    try {
      const raw = await (await env.cache()).getItemRaw(index)
      if (!raw) return undefined
      const { tag, at, etag } = JSON.parse(new TextDecoder().decode(raw)) as Record<keyof Remembered, unknown>
      if (typeof tag !== "string" || typeof at !== "number") return undefined
      return { tag, at, ...(typeof etag === "string" ? { etag } : {}) }
    } catch {
      return undefined
    }
  }

  async function remember(index: string, value: Remembered, ttl: number): Promise<void> {
    if (endpoint.dev) return
    try {
      await (await env.cache()).setItemRaw(index, encoder.encode(JSON.stringify(value)), { ttl })
    } catch {}
  }

  const freshTag = (last: Remembered | undefined, fresh: number) =>
    last !== undefined && Date.now() - last.at < fresh ? last.tag : undefined

  /** One upstream fetch per URL at a time, shared by the requests that wait for it. */
  function obtain(url: URL): Promise<Fetched | ImageRefusal> {
    let work = fetching.get(url.href)
    if (work === undefined) {
      work = (async (): Promise<Fetched | ImageRefusal> => {
        const got = await fetchRemote(url, remote)
        if (isRefusal(got)) return got
        const tag = got.etag ?? `#${await sha256(owned(got.bytes))}`
        await remember(await indexKey(url.href), { tag, at: Date.now() }, REMOTE_FRESH / 1000)
        return { bytes: got.bytes, tag }
      })().finally(() => fetching.delete(url.href))
      fetching.set(url.href, work)
    }
    return work
  }

  async function findRemote(
    source: NonNullable<ImageRequest["remote"]>,
    search: string,
  ): Promise<Source | ImageRefusal> {
    let url: URL
    try {
      url = new URL(`${source.protocol}//${source.host}${source.path}${search}`)
    } catch {
      return refuse(403, `remote host ${source.host} is not in image.domains`)
    }
    if (!allowed(url)) return refuse(403, `remote host ${url.hostname} is not in image.domains`)
    const known = freshTag(await recall(await indexKey(url.href)), REMOTE_FRESH)
    const id = `remote:${url.href}`
    return {
      id,
      external: true,
      tag: known === undefined ? undefined : `${id}\n${known}`,
      pinned: false,
      async read() {
        const got = await obtain(url)
        return isRefusal(got) ? got : { tag: `${id}\n${got.tag}`, bytes: got.bytes }
      },
    }
  }

  const blobIndexKey = async (key: string) => `image-blob:${(await sha256(encoder.encode(key))).slice(0, 16)}`
  const blobNotFound = (key: string) => refuse(404, `blob ${JSON.stringify(key)} not found`)

  interface BlobSource {
    store: ImageBlobStore
    /** The key of the URL, for a message. */
    key: string
    pathname: string
    /** What the hash of the bytes is remembered under. */
    index: string
    /** `pathname`, and the prefix of a module's store, whose blobs may be others. */
    name: string
    /** The one `head` of a request, which its renewal and its read share. */
    head?: Promise<BlobHead>
    /** When the request stops waiting for the store. */
    until?: number
  }

  async function withDeadline<T>(source: BlobSource, work: (expired: Promise<ImageRefusal>) => Promise<T>): Promise<T> {
    source.until ??= performance.now() + timeout
    const { promise, resolve } = Promise.withResolvers<ImageRefusal>()
    const timer = setTimeout(
      () => resolve(refuse(504, `blob read timed out after ${timeout / 1000} s`)),
      source.until - performance.now(),
    )
    try {
      return await work(promise)
    } finally {
      clearTimeout(timer)
    }
  }

  const tooLarge = () => refuse(413, "blob source is larger than image.maxBytes")

  /** `undefined` when the store has no `head` or it fails: then `get` alone decides. */
  async function headBlob(
    source: BlobSource,
    expired: Promise<ImageRefusal>,
  ): Promise<NonNullable<BlobHead> | ImageRefusal | undefined> {
    if (source.store.head === undefined) return undefined
    try {
      const head = await Promise.race([(source.head ??= source.store.head(source.pathname)), expired])
      if (head === undefined) return blobNotFound(source.key)
      return !isRefusal(head) && head.size > endpoint.maxBytes ? tooLarge() : head
    } catch {
      return undefined
    }
  }

  async function renewBlob(source: BlobSource, last: Remembered): Promise<string | ImageRefusal | undefined> {
    const at = Date.now()
    const head = await withDeadline(source, (expired) => headBlob(source, expired))
    if (head === undefined || isRefusal(head)) return head
    if (head.etag !== last.etag) return undefined
    await remember(source.index, { ...last, at }, VARIANT_TTL)
    return last.tag
  }

  /**
   * The tag is the hash of the bytes read, so a put between two reads can never file new bytes under an old tag. `head` comes before
   * `get`: a put between the two leaves an old ETag beside new bytes, which are read again, and never a new ETag beside old bytes.
   */
  async function readBlob(source: BlobSource, guarded: boolean): Promise<Fetched | ImageRefusal> {
    const { store, key, pathname, index, name } = source
    const read = await withDeadline(source, async (expired) => {
      const head = guarded ? undefined : await headBlob(source, expired)
      if (isRefusal(head)) return head
      const file = await Promise.race([store.get(pathname), expired])
      if (isRefusal(file)) return file
      if (file === undefined) return blobNotFound(key)
      if (file.size > endpoint.maxBytes) return tooLarge()
      const body = await Promise.race([file.arrayBuffer(), expired])
      if (isRefusal(body)) return body
      return { bytes: new Uint8Array(body), etag: head?.size === body.byteLength ? head.etag : undefined }
    })
    if (isRefusal(read)) return read
    const { bytes, etag } = read
    const tag = `blob:${name}\n#${await sha256(bytes)}`
    const last = { tag, at: Date.now() }
    if (etag) await remember(index, { ...last, etag }, VARIANT_TTL)
    else await remember(index, last, BLOB_FRESH / 1000)
    return { tag, bytes }
  }

  async function findBlob(
    store: ImageBlobStore | undefined,
    key: string,
    event: HamurEvent | undefined,
    prefix?: string,
  ): Promise<Source | ImageRefusal> {
    if (encoder.encode(key).length > MAX_BLOB_KEY_BYTES)
      return refuse(400, `blob key is longer than ${MAX_BLOB_KEY_BYTES} bytes`)
    if (store === undefined || key.split("/").some((segment) => segment.startsWith("."))) return blobNotFound(key)
    let pathname = key
    let gated: string | undefined
    if (store.allow !== undefined) {
      const answer = event !== undefined && (await store.allow(key, event))
      if (!answer) return blobNotFound(key)
      if (answer === true) gated = kept
      else if (typeof answer === "string") {
        gated = ASKED
        pathname = answer
      } else pathname = answer.pathname
    }
    const name = prefix === undefined ? pathname : `${prefix}\n${pathname}`
    const source: BlobSource = { store, key, pathname, name, index: await blobIndexKey(name) }
    const last = await recall(source.index)
    return {
      id: `blob:${name}`,
      external: true,
      tag: freshTag(last, BLOB_FRESH),
      pinned: false,
      gated,
      renew: last?.etag === undefined ? undefined : () => renewBlob(source, last),
      read: (guarded) => readBlob(source, guarded),
    }
  }

  async function findLocal(parsed: ImageRequest, event: HamurEvent | undefined): Promise<Source | ImageRefusal> {
    const path = parsed.path!
    const shown = `/${path}`
    const notFound = refuse(404, `source ${JSON.stringify(shown)} not found`)
    if (endpoint.blobPrefix !== undefined && shown.startsWith(endpoint.blobPrefix))
      return findBlob(env.blob, shown.slice(endpoint.blobPrefix.length), event)
    const added = env.stores?.find((store) => shown.startsWith(store.prefix))
    if (added !== undefined) return findBlob(added.store(), shown.slice(added.prefix.length), event, added.prefix)
    if (
      path.split("/").some((segment) => segment.startsWith(".")) ||
      path.startsWith(IMAGE_ROUTE) ||
      path.startsWith(route)
    )
      return notFound

    const asset = assetsDir !== "" && path.startsWith(assetsDir)
    if (asset ? !/\.(?:jpe?g|png|webp)$/i.test(path) : !SOURCE_FILE.test(path)) return notFound
    const pinned = parsed.v !== undefined || asset
    let tag: string | undefined
    let width: number | undefined
    if (!endpoint.dev && !asset) {
      const entry = Object.hasOwn(sources, shown) ? sources[shown] : undefined
      if (entry === undefined) return notFound
      if (parsed.v !== undefined && parsed.v !== entry[3])
        return refuse(404, `source ${JSON.stringify(shown)} has no version v_${parsed.v}`)
      tag = `${shown}@${entry[3]}`
      width = entry[0]
    }
    return {
      id: shown,
      external: false,
      tag,
      pinned,
      ...(width === undefined ? {} : { width }),
      async read() {
        const bytes = await (asset ? env.readAsset(path) : env.readSource(path))
        if (!bytes) return notFound
        return { tag: tag ?? (endpoint.dev ? await sha256(owned(bytes)) : shown), bytes }
      },
    }
  }

  const variantKey = async (tag: string, request: ImageRequest) =>
    `image:${(await sha256(encoder.encode(`${tag}\n${request.modifiers}\n${request.extension}`))).slice(0, 16)}`

  async function cached(key: string) {
    try {
      return await (await env.cache()).getItemRaw(key)
    } catch (error) {
      cacheFailed(error)
      return undefined
    }
  }

  async function produce(
    key: string,
    request: ImageRequest,
    bytes: Uint8Array,
    size: SourceSize,
    guarded: boolean,
  ): Promise<Uint8Array | ImageRefusal> {
    let output: Uint8Array
    try {
      output = await transform(owned(bytes), request, size, endpoint.maxPixels)
    } catch (error) {
      return refusalOf(error)
    }
    if (guarded) return output
    try {
      await (await env.cache()).setItemRaw(key, output, { ttl: VARIANT_TTL })
    } catch (error) {
      cacheFailed(error)
    }
    return output
  }

  async function variant(
    source: Source,
    request: ImageRequest,
    guarded: boolean,
    condition: string | null,
    event?: HamurEvent,
  ): Promise<Variant | ImageRefusal> {
    const ownWidth = request.w !== undefined && !options.widths.includes(request.w)
    const wrongWidth = () =>
      refuse(400, `width ${request.w} is not an allowed size (image.widths, or the source's own width)`)
    if (ownWidth && source.width !== undefined && request.w !== source.width) return wrongWidth()

    let known: string | undefined
    if (source.tag !== undefined && (!ownWidth || source.width !== undefined)) {
      known = await variantKey(source.tag, request)
      if (matchesTag(condition, `"${known}"`)) return { key: known }
      const output = guarded ? undefined : await cached(known)
      if (output) return { key: known, output }
    }

    const id = JSON.stringify([source.id, request.path, request.modifiers, request.extension, guarded])
    if (event) disableIdleTimeout(event)
    const joined = running.get(id)
    if (joined) {
      // Only skip encoding when every waiter can use the same conditional reply.
      if (joined.condition !== condition) joined.condition = null
      return joined.result
    }
    let held = source.external ? reads : transforms
    if (held.full) return refuse(503, "transform queue is full")

    const job = { condition, result: held.take().then(run) }
    running.set(id, job)
    return job.result

    async function run(): Promise<Variant | ImageRefusal> {
      try {
        if (known && !guarded) {
          const output = await cached(known)
          if (output) return { key: known, output }
        }
        if (source.tag === undefined && !ownWidth && !guarded) {
          const tag = await source.renew?.()
          if (isRefusal(tag)) return tag
          if (tag !== undefined) {
            known = await variantKey(tag, request)
            if (matchesTag(job.condition, `"${known}"`)) return { key: known }
            const output = await cached(known)
            if (output) return { key: known, output }
          }
        }
        const loaded = await source.read(guarded)
        if (isRefusal(loaded)) return loaded
        const { tag, bytes } = loaded
        let size: SourceSize | undefined
        if (ownWidth && source.width === undefined) {
          const checked = checkSource(bytes, endpoint.maxPixels)
          if (isRefusal(checked)) return checked
          if (checked.width !== request.w) return wrongWidth()
          size = checked
        }
        const key = known && tag === source.tag ? known : await variantKey(tag, request)
        if (matchesTag(job.condition, `"${key}"`)) return { key }
        if (!guarded && key !== known) {
          const output = await cached(key)
          if (output) return { key, output }
        }
        const checked = size ?? checkSource(bytes, endpoint.maxPixels)
        if (isRefusal(checked)) return checked
        if (held === reads) {
          await transforms.take()
          reads.release()
          held = transforms
        }
        return { key, output: await produce(key, request, bytes, checked, guarded) }
      } finally {
        running.delete(id)
        held.release()
      }
    }
  }

  return async (incoming, access, event) => {
    const head = incoming.method === "HEAD"
    const { pathname, search } = new URL(incoming.url)
    const parsed = pathname.startsWith(prefix)
      ? parseImagePath(pathname.slice(prefix.length))
      : refuse(404, "not found")
    if (isRefusal(parsed)) return answerText(parsed, head)
    const guarded =
      parsed.path !== undefined &&
      access !== undefined &&
      (await access(`/${parsed.path.split("/").map(encodeURIComponent).join("/")}`))
    const source =
      parsed.remote === undefined ? await findLocal(parsed, event) : await findRemote(parsed.remote, search)
    if (isRefusal(source)) return answerText(source, head)
    const condition = incoming.headers.get("if-none-match")
    const result = await variant(source, parsed, guarded, condition, event)
    if (isRefusal(result)) return answerText(result, head)
    const etag = `"${result.key}"`
    const headers = {
      "content-type": TYPES[parsed.extension],
      etag,
      "cache-control": guarded
        ? PRIVATE
        : endpoint.dev
          ? "no-cache"
          : source.pinned
            ? IMMUTABLE
            : (source.gated ?? shared),
      "x-content-type-options": "nosniff",
    }
    if (matchesTag(condition, etag)) return new Response(null, { status: 304, headers })
    const output = result.output!
    if (isRefusal(output)) return answerText(output, head)
    return new Response(head ? null : owned(output), { status: 200, headers })
  }
}
