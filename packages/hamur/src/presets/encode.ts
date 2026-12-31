import { entityTags, filePreconditionFailed, matchesETag, validatorsMatch } from "../shared/validators.ts"
import { acceptedCodings } from "../shared/accept.ts"
import { wholeFileOf, type FileTemplate, type WholeFile } from "../shared/static.ts"
import { hash } from "node:crypto"
import { constants, createBrotliCompress, createDeflate, createGzip } from "node:zlib"
import * as zlib from "node:zlib"
import type { Transform } from "node:stream"
import type { CompressCoding, CompressOptions } from "../config/types.ts"
import { builtFrom, heldBody, holdBody, isBufferedBody, isReadyBody } from "../server/handler.ts"
import type { OpenStep, AnswerStep } from "../runtime/handler/platform-steps.ts"
import type { AppHandler } from "./bun.ts"

export const COMPRESSIBLE =
  /^(text\/|application\/(javascript|x-javascript|json|ld\+json|manifest\+json|xml|x-ndjson|wasm|vnd\.ms-fontobject|[\w.-]+\+(json|xml))|image\/(svg\+xml|x-icon|vnd\.microsoft\.icon)|font\/(ttf|otf))/
const NO_BODY = new Set([101, 204, 205, 206, 304])
const utf8 = new TextEncoder()

type Fetch = AppHandler["fetch"]

type Encoder = Transform & { flush(kind: number, callback: () => void): void; flush(callback: () => void): void }

/** The largest whole body compressed in one call; a larger one goes through the stream encoder, off the event loop. */
export const SYNC_COMPRESS_LIMIT = 256 * 1024

function encoder(coding: CompressCoding): Encoder {
  if (coding === "gzip") return createGzip() as Encoder
  if (coding === "deflate") return createDeflate() as Encoder
  if (coding === "zstd") return zlib.createZstdCompress() as Encoder
  return createBrotliCompress({ params: { [constants.BROTLI_PARAM_QUALITY]: 4 } }) as Encoder
}

/** The first of `encodings` the header accepts, or `undefined` for the identity form. */
export function negotiate(header: string | null, encodings: readonly CompressCoding[]): CompressCoding | undefined {
  if (header === null) return undefined
  const accepted = acceptedCodings(header)
  return encodings.find((coding) => accepted.quality(coding) > 0)
}

function appendVary(headers: Headers): void {
  const vary = headers.get("vary")
  if (vary === null) headers.set("vary", "Accept-Encoding")
  else if (vary.trim() !== "*" && !/(^|,)\s*accept-encoding\s*(,|$)/i.test(vary))
    headers.set("vary", `${vary}, Accept-Encoding`)
}

function suffixETag(headers: Headers, coding: string): void {
  const etag = headers.get("etag")
  if (etag !== null && !etag.startsWith("W/") && etag.endsWith('"') && etag.length > 1)
    headers.set("etag", `${etag.slice(0, -1)}-${coding}"`)
}

/** A strong ETag the client got for a compressed form is the handler's own with `-<coding>` removed. */
function strippedETags(header: string, coding: string): string[] {
  const suffix = `-${coding}"`
  const stripped: string[] = []
  for (const tag of entityTags(header)) if (tag.endsWith(suffix)) stripped.push(`${tag.slice(0, -suffix.length)}"`)
  return stripped
}

const brotliWhole = (length: number) => ({
  params: { [constants.BROTLI_PARAM_QUALITY]: 4, [constants.BROTLI_PARAM_SIZE_HINT]: length },
})

export function compressSync(bytes: Uint8Array, coding: CompressCoding): Uint8Array {
  if (coding === "gzip") return zlib.gzipSync(bytes)
  if (coding === "deflate") return zlib.deflateSync(bytes)
  if (coding === "zstd") return zlib.zstdCompressSync(bytes)
  return zlib.brotliCompressSync(bytes, brotliWhole(bytes.length))
}

/** `compressSync` off the event loop. */
function compressAsync(bytes: Uint8Array, coding: CompressCoding): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const done = (error: Error | null, made: Buffer) => (error ? reject(error) : resolve(new Uint8Array(made)))
    if (coding === "gzip") zlib.gzip(bytes, done)
    else if (coding === "deflate") zlib.deflate(bytes, done)
    else if (coding === "zstd") zlib.zstdCompress(bytes, done)
    else zlib.brotliCompress(bytes, brotliWhole(bytes.length), done)
  })
}

/**
 * Compressed public files by path and coding, one version of each, least recently used out past `bytes`. Requests for
 * a file being compressed wait for that one. `undefined`, with `read` not called or its failure already reported to
 * the request that called it, when the caller has to compress its own body: a file above `file` bytes, or more than
 * `reading` bytes of files being compressed at once.
 */
export function keptFiles(limits: { file: number; bytes: number; reading: number }) {
  const store = new Map<string, { version: string; body: Uint8Array }>()
  const pending = new Map<string, Promise<Uint8Array>>()
  let held = 0
  let reading = 0
  const cost = (key: string, body: Uint8Array) => body.byteLength + key.length * 2
  const drop = (key: string) => {
    const old = store.get(key)
    if (!old) return
    store.delete(key)
    held -= cost(key, old.body)
  }
  return {
    get(
      { path, version, size }: WholeFile,
      coding: CompressCoding,
      read: () => Promise<ArrayBuffer>,
    ): Uint8Array | Promise<Uint8Array | undefined> | undefined {
      const key = `${coding}:${path}`
      const found = store.get(key)
      if (found?.version === version) {
        store.delete(key)
        store.set(key, found)
        return found.body
      }
      const job = `${key}:${version}`
      const running = pending.get(job)
      if (running) return running.catch(() => undefined)
      if (size > limits.file || reading + size > limits.reading) return undefined
      reading += size
      const made = read()
        .then(async (whole) => {
          const body = await compressAsync(new Uint8Array(whole), coding)
          if (whole.byteLength === size && cost(key, body) <= limits.bytes) {
            drop(key)
            store.set(key, { version, body })
            held += cost(key, body)
            for (const oldest of store.keys()) {
              if (held <= limits.bytes) break
              drop(oldest)
            }
          }
          return body
        })
        .finally(() => {
          reading -= size
          pending.delete(job)
        })
      pending.set(job, made)
      return made
    },
    get size() {
      return store.size
    },
    get bytes() {
      return held
    },
  }
}

const MiB = 1024 * 1024
const kept = keptFiles({ file: 4 * MiB, bytes: 32 * MiB, reading: 16 * MiB })

type PackedCache = {
  /** The compressed form of `bytes` in `coding`, from the store when an equal body was compressed before. */
  get(bytes: Uint8Array, coding: CompressCoding): Uint8Array
  readonly size: number
  readonly bytes: number
}

/**
 * Compressed bodies by coding and the SHA-256 of the body: equal bytes and one coding give equal output, whoever
 * asked. The least recently used entry goes first once either bound is passed; a body above `SYNC_COMPRESS_LIMIT`
 * is never stored.
 */
export function packedCache(
  limits: { entries: number; bytes: number },
  compress: (bytes: Uint8Array, coding: CompressCoding) => Uint8Array = compressSync,
): PackedCache {
  const store = new Map<string, Uint8Array>()
  let held = 0
  return {
    get(bytes, coding) {
      if (bytes.length > SYNC_COMPRESS_LIMIT) return compress(bytes, coding)
      const key = `${coding}:${bytes.length}:${hash("sha256", bytes, "hex")}`
      const found = store.get(key)
      if (found !== undefined) {
        store.delete(key)
        store.set(key, found)
        return found
      }
      const made = compress(bytes, coding)
      if (made.byteLength > limits.bytes) return made
      store.set(key, made)
      held += made.byteLength
      for (const [oldest, old] of store) {
        if (store.size <= limits.entries && held <= limits.bytes) break
        store.delete(oldest)
        held -= old.byteLength
      }
      return made
    },
    get size() {
      return store.size
    },
    get bytes() {
      return held
    },
  }
}

const packed = packedCache({ entries: 512, bytes: 16 * 1024 * 1024 })

/** The most bytes of small chunks written to the encoder at once; a chunk as large as this goes alone. In Bun 1.5 the same bytes in writes just above 4 KiB take several times as long. */
const GATHER_BYTES = 4 * 1024
/** How long, in ms, reading ready chunks may keep the event loop from other requests. */
const GATHER_TIME = 0.5

/**
 * Each chunk is written and flushed at once. The chunks that are ready while a flush runs are copied, since their
 * source may use their memory again once the next one is read, and go out together in the next flush.
 */
function compressedStream(source: ReadableStream<Uint8Array>, coding: CompressCoding): ReadableStream<Uint8Array> {
  const z = encoder(coding)
  const reader = source.getReader()
  let next: ReturnType<typeof reader.read> | undefined
  let filling = new Uint8Array(GATHER_BYTES)
  let written = new Uint8Array(GATHER_BYTES)
  let gathered = 0
  let pulling = false
  let failure: { error: unknown } | undefined
  let ending: ReturnType<typeof setImmediate> | undefined
  const flushKind = coding === "gzip" || coding === "deflate" ? constants.Z_SYNC_FLUSH : undefined
  let stopped = false
  let produced = false
  const stop = (reason: unknown) => {
    if (stopped) return
    stopped = true
    z.destroy()
    const cancelled = reader.cancel(reason)
    reader.releaseLock()
    return cancelled
  }
  const flush = () =>
    new Promise<void>((resolve) =>
      flushKind === undefined ? z.flush(() => resolve()) : z.flush(flushKind, () => resolve()),
    )
  const gather = (value: Uint8Array) => {
    if (!(value instanceof Uint8Array) || value.byteLength >= GATHER_BYTES) return false
    if (gathered + value.byteLength > GATHER_BYTES) return false
    filling.set(value, gathered)
    gathered += value.byteLength
    return true
  }
  const gatherUntil = async (flushed: Promise<void>) => {
    const end = performance.now() + GATHER_TIME
    do {
      next ??= reader.read()
      const read = await Promise.race([next, flushed]).catch(() => undefined)
      // `next` keeps what is not gathered: a pending read, a large chunk, the end or the failure of the source
      if (!read || read.done || stopped || !gather(read.value)) break
      next = undefined
    } while (performance.now() < end)
    await flushed
  }
  let fail: (error: unknown) => void
  return new ReadableStream<Uint8Array>({
    start(controller) {
      z.on("data", (chunk: Buffer) => {
        if (stopped) return
        produced = true
        controller.enqueue(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength))
      })
      z.on("end", () => {
        if (stopped) return
        stopped = true
        reader.releaseLock()
        controller.close()
      })
      fail = (error) => {
        if (stopped) return
        controller.error(error)
        void stop(error)?.catch(() => {})
      }
      z.on("error", fail)
      // A full output queue suspends pull(), so a failed producer may have no pending read.
      // A running pull() sends what was read before the failure first.
      void reader.closed.catch((error) => {
        if (stopped) return
        failure = { error }
        if (!pulling) fail(error)
      })
    },
    async pull() {
      clearImmediate(ending)
      produced = false
      pulling = true
      try {
        while (!produced && !stopped) {
          if (gathered === 0) {
            const { done, value } = await (next ?? reader.read())
            next = undefined
            if (stopped) return
            if (done) return void z.end()
            if (!gather(value)) {
              z.write(value)
              await flush()
              continue
            }
          }
          z.write(filling.subarray(0, gathered))
          ;[filling, written] = [written, filling]
          gathered = 0
          await gatherUntil(flush())
        }
      } catch (error) {
        void stop(error)?.catch(() => {})
        throw error
      } finally {
        pulling = false
        // A client that reads on has called pull() again by then, which finds the failure in its turn.
        if (failure) ending = setImmediate(fail, failure.error)
      }
    },
    // A source that failed answers cancel() with its failure, which is not one of the cancel.
    cancel: (reason) => stop(reason)?.catch((error) => (failure ? undefined : Promise.reject(error))),
  })
}

/** The coding a request's answer may be compressed in: the first of `encodings` it accepts, none for a range or a method but `GET` and `HEAD`. */
function codingOf({ method, headers }: Request, { encodings }: CompressOptions) {
  if ((method !== "GET" && method !== "HEAD") || headers.has("range")) return
  return negotiate(headers.get("accept-encoding"), encodings)
}

function withOwnETags(request: Request, coding: CompressCoding): Request {
  let headers: Headers | undefined
  for (const name of ["if-none-match", "if-match"]) {
    const value = request.headers.get(name)
    if (value === null) continue
    const stripped = strippedETags(value, coding)
    if (!stripped.length) continue
    headers ??= new Headers(request.headers)
    headers.set(name, [value, ...stripped].join(", "))
  }
  return headers ? new Request(request, { headers }) : request
}

/** `compressionSteps` around one `fetch`, for the files the bun preset holds in memory. */
export function compressing(handler: Pick<AppHandler, "fetch">, options: CompressOptions): { fetch: Fetch } {
  return {
    async fetch(request, platform) {
      const coding = codingOf(request, options)
      if (coding === undefined) return handler.fetch(request, platform)
      const response = await handler.fetch(withOwnETags(request, coding), platform)
      return encodeResponse(request, response, coding, options)
    },
  }
}

/**
 * `server.compress` for the bun and node presets. Picks the first of `encodings` the request accepts and
 * compresses a compressible answer of `threshold` bytes or more when its length is known, a whole body of up to
 * `SYNC_COMPRESS_LIMIT` bytes in one call, and a stream as its chunks arrive. `declareLength` is for a server
 * that sends a short whole answer chunked unless it has a `content-length`.
 */
export function compressionSteps(
  options: CompressOptions,
  { declareLength = false }: { declareLength?: boolean } = {},
): {
  open: OpenStep[]
  finish: AnswerStep[]
} {
  return {
    open: [
      {
        name: "coded etags",
        kind: "before",
        run(ctx) {
          if (!ctx.request.headers.has("if-none-match") && !ctx.request.headers.has("if-match")) return undefined
          const coding = codingOf(ctx.request, options)
          if (coding !== undefined) ctx.request = withOwnETags(ctx.request, coding)
          return undefined
        },
      },
    ],
    finish: [
      {
        name: "compression",
        run({ native }, response) {
          const coding = codingOf(native, options)
          return coding === undefined ? response : encodeResponse(native, response, coding, options, { declareLength })
        },
      },
    ],
  }
}

async function encodeResponse(
  request: Request,
  response: Response,
  coding: CompressCoding,
  options: CompressOptions,
  { declareLength = false }: { declareLength?: boolean } = {},
): Promise<Response> {
  if (NO_BODY.has(response.status))
    return response.status === 304 ? suffixedNotModified(request, response, coding) : response
  if (request.method === "HEAD") return headOfCompressed(response, coding, options)
  const built = builtFrom(response)
  const length = built === undefined ? undefined : Buffer.byteLength(built)
  if (length !== undefined && length < options.threshold) {
    if (declareLength && response.body && mayCompress(response.headers) && !response.headers.has("content-length"))
      response.headers.set("content-length", String(length))
    return response
  }
  if (!response.body || !mayCompress(response.headers)) return response
  const file = wholeFileOf(response)
  if (file && !declaresBelow(response.headers, options.threshold) && !isPrivate(response.headers)) {
    const body = await kept.get(file, coding, () => response.arrayBuffer())
    if (body) return keptAnswer(response, body, coding)
  }
  return compressed(response, response.body, coding, options)
}

function mayCompress(headers: Headers): boolean {
  const type = headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? ""
  return (
    !headers.has("content-encoding") &&
    type !== "text/event-stream" &&
    COMPRESSIBLE.test(type) &&
    !/(^|[\s,])no-transform([\s,;=]|$)/i.test(headers.get("cache-control") ?? "")
  )
}

const isPrivate = (headers: Headers) =>
  /(^|[\s,])(private|no-store)([\s,;=]|$)/i.test(headers.get("cache-control") ?? "")

function keptAnswer(response: Response, body: Uint8Array, coding: CompressCoding): Response {
  if (!response.bodyUsed) void response.body?.cancel().catch(() => {})
  const headers = new Headers(response.headers)
  markCoded(headers, coding)
  headers.set("content-length", String(body.byteLength))
  const init = { status: response.status, statusText: response.statusText, headers }
  return holdBody(new Response(body as BodyInit, init), body)
}

function declaresBelow(headers: Headers, threshold: number): boolean {
  const length = headers.get("content-length")
  return length !== null && Number(length) < threshold
}

/** The headers of an answer whose body goes out in `coding`; its length is known only once it is compressed. */
function markCoded(headers: Headers, coding: CompressCoding): void {
  appendVary(headers)
  headers.set("content-encoding", coding)
  headers.delete("content-length")
  headers.delete("accept-ranges")
  suffixETag(headers, coding)
}

/**
 * RFC 9110 §9.3.2: a `HEAD` answer has the headers of its `GET` without those only the content gives. With no
 * `content-length`, whether `GET` compresses is one of these, and so is which strong ETag it has.
 */
function headOfCompressed(response: Response, coding: CompressCoding, { threshold }: CompressOptions): Response {
  if (!mayCompress(response.headers) || declaresBelow(response.headers, threshold)) return response
  const headers = new Headers(response.headers)
  if (headers.has("content-length")) markCoded(headers, coding)
  else if (!headers.get("etag")?.startsWith("W/")) headers.delete("etag")
  void response.body?.cancel().catch(() => {})
  return new Response(null, { status: response.status, statusText: response.statusText, headers })
}

async function compressed(
  response: Response,
  body: ReadableStream<Uint8Array>,
  coding: CompressCoding,
  options: CompressOptions,
): Promise<Response> {
  const headers = new Headers(response.headers)
  const init = { status: response.status, statusText: response.statusText }
  if (declaresBelow(headers, options.threshold)) return response
  let source = body
  let bytes: Uint8Array | undefined
  if (!headers.has("content-length") && (isBufferedBody(response) || isReadyBody(response))) {
    const held = heldBody(response)
    bytes = typeof held === "string" ? utf8.encode(held) : (held ?? new Uint8Array(await response.arrayBuffer()))
    if (bytes.length < options.threshold) {
      headers.set("content-length", String(bytes.length))
      return holdBody(new Response(bytes as BodyInit, { ...init, headers }), bytes)
    }
    if (bytes.length > SYNC_COMPRESS_LIMIT) source = new Blob([bytes as BlobPart]).stream()
  }
  markCoded(headers, coding)
  if (bytes !== undefined && bytes.length <= SYNC_COMPRESS_LIMIT) {
    const encoded = packed.get(bytes, coding)
    headers.set("content-length", String(encoded.byteLength))
    return holdBody(new Response(encoded as BodyInit, { ...init, headers }), encoded)
  }
  return new Response(compressedStream(source, coding), { ...init, headers })
}

/** The 304 of a client that holds the compressed form of a strong tag carries that form, unless the handler already answered with the tag the client sent. */
function suffixedNotModified(request: Request, response: Response, coding: CompressCoding): Response {
  const etag = response.headers.get("etag")
  const sent = request.headers.get("if-none-match")
  if (
    etag === null ||
    sent === null ||
    etag.startsWith("W/") ||
    matchesETag(sent, etag) ||
    !matchesETag(sent, `${etag.slice(0, -1)}-${coding}"`)
  )
    return response
  const headers = new Headers(response.headers)
  appendVary(headers)
  suffixETag(headers, coding)
  return new Response(null, { status: 304, statusText: response.statusText, headers })
}

export function staticEncoder(compress: CompressOptions) {
  return (
    bytes: Uint8Array<ArrayBuffer>,
    { headers, body }: FileTemplate,
    plain: (request: Request) => Promise<Response>,
  ) => {
    if (bytes.length < compress.threshold || !mayCompress(headers)) return plain
    const slow = compressing({ fetch: plain }, compress)
    const variants = new Map<CompressCoding, { body: Uint8Array; headers: Headers }>()
    return (request: Request) => {
      const coding = request.method === "GET" ? codingOf(request, compress) : undefined
      if (coding === undefined) return slow.fetch(request)
      const asked = withOwnETags(request, coding)
      // A stale validator must get the same bytes as a plain GET. The stream encoder flushes between chunks.
      if (filePreconditionFailed(asked.headers, headers, body) || validatorsMatch(asked.headers, headers))
        return slow.fetch(request)
      let variant = variants.get(coding)
      if (!variant) {
        const body = compressSync(bytes, coding)
        const sent = new Headers(headers)
        markCoded(sent, coding)
        sent.set("content-length", String(body.byteLength))
        variants.set(coding, (variant = { body, headers: sent }))
      }
      return new Response(variant.body as BodyInit, { headers: variant.headers })
    }
  }
}
