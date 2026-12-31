import { expect, spyOn, test } from "bun:test"
import { Writable } from "node:stream"
import * as zlib from "node:zlib"
import { brotliDecompressSync, gunzipSync, inflateSync, zstdDecompressSync } from "node:zlib"
import { throughPlatform } from "../runtime/handler/platform-steps.ts"
import { answerFile, staticHeaders } from "../shared/static.ts"
import { acceptedCodings } from "../shared/accept.ts"
import { writeNodeBody } from "./node-body.ts"
import { compressionSteps, negotiate, packedCache, SYNC_COMPRESS_LIMIT } from "./encode.ts"
import { holdBody, markBufferedBody, markReadyBody } from "../server/handler.ts"
import type { CompressCoding } from "../config/types.ts"

const OPTIONS = { threshold: 1024, encodings: ["zstd", "br", "gzip"] as Array<"zstd" | "br" | "gzip" | "deflate"> }
const HTML = `<html><body>${"hello world ".repeat(300)}</body></html>`

function served(make: (request: Request) => Response, options = OPTIONS) {
  const seen: Request[] = []
  const answer = throughPlatform(compressionSteps(options), (request) => {
    seen.push(request)
    return make(request)
  })
  return {
    seen,
    get: async (headers: Record<string, string> = {}, method = "GET") =>
      answer(new Request("http://x/", { method, headers })),
  }
}

const html = (body: BodyInit = HTML, headers: Record<string, string> = {}) =>
  new Response(body, { headers: { "content-type": "text/html; charset=utf-8", ...headers } })
const buffered = (body: string, headers: Record<string, string> = {}) => markBufferedBody(html(body, headers))
const text = async (response: Response, decode: (bytes: Uint8Array) => Uint8Array) =>
  new TextDecoder().decode(decode(new Uint8Array(await response.arrayBuffer())))

test("q-values rank nothing, they only accept or refuse; * covers the codings not listed", () => {
  expect(negotiate("br", ["zstd", "br", "gzip"])).toBe("br")
  expect(negotiate("gzip, br", ["zstd", "br", "gzip"])).toBe("br")
  expect(negotiate("br;q=0, gzip", ["zstd", "br", "gzip"])).toBe("gzip")
  expect(negotiate("*", ["br", "gzip"])).toBe("br")
  expect(negotiate("*;q=0, gzip", ["br", "gzip"])).toBe("gzip")
  expect(negotiate("identity;q=0", ["br", "gzip"])).toBeUndefined()
  expect(negotiate("identity", ["br", "gzip"])).toBeUndefined()
  expect(negotiate("deflate", ["br", "gzip"])).toBeUndefined()
  expect(negotiate("GZIP;Q=0.5", ["br", "gzip"])).toBe("gzip")
  expect(negotiate("gzip;q=abc", ["gzip"])).toBeUndefined()
  expect(negotiate(null, ["gzip"])).toBeUndefined()
  expect(acceptedCodings("br;q=0.5, *;q=0.1").quality("gzip")).toBe(0.1)
})

test("each request is answered in the coding its own Accept-Encoding asks for, including long and repeated headers", async () => {
  const app = served(() => html())
  for (let round = 0; round < 2; round++)
    for (let i = 0; i < 100; i++) {
      const header = i % 2 ? `gzip;q=0.${i}, br;q=0` : `br, x-${i}`
      expect((await app.get({ "accept-encoding": header })).headers.get("content-encoding")).toBe(i % 2 ? "gzip" : "br")
    }
  expect((await app.get({ "accept-encoding": `${"x".repeat(300)}, gzip` })).headers.get("content-encoding")).toBe(
    "gzip",
  )
  expect((await app.get()).headers.get("content-encoding")).toBeNull()
})

test("GET with Accept-Encoding: br answers content-encoding br that decodes to the same HTML, with Vary and no content-length", async () => {
  const response = await served(() => html(HTML, { "content-length": String(HTML.length) })).get({
    "accept-encoding": "br",
  })
  expect(response.headers.get("content-encoding")).toBe("br")
  expect(response.headers.get("vary")).toBe("Accept-Encoding")
  expect(response.headers.has("content-length")).toBe(false)
  expect(await text(response, brotliDecompressSync)).toBe(HTML)
})

test("gzip and deflate decode to the same body; the first coding of encodings the client accepts wins", async () => {
  const gzip = await served(() => html()).get({ "accept-encoding": "gzip, deflate" })
  expect(gzip.headers.get("content-encoding")).toBe("gzip")
  expect(await text(gzip, gunzipSync)).toBe(HTML)
  const deflate = await served(() => html(), { threshold: 1024, encodings: ["deflate"] }).get({
    "accept-encoding": "gzip, deflate",
  })
  expect(deflate.headers.get("content-encoding")).toBe("deflate")
  expect(await text(deflate, inflateSync)).toBe(HTML)
  const server = await served(() => html()).get({ "accept-encoding": "gzip, br" })
  expect(server.headers.get("content-encoding")).toBe("br")
})

test("Vary joins an existing Vary and is not repeated", async () => {
  const joined = await served(() => html(HTML, { vary: "Cookie" })).get({ "accept-encoding": "gzip" })
  expect(joined.headers.get("vary")).toBe("Cookie, Accept-Encoding")
  const kept = await served(() => html(HTML, { vary: "accept-encoding" })).get({ "accept-encoding": "gzip" })
  expect(kept.headers.get("vary")).toBe("accept-encoding")
})

test("a request without an acceptable coding gets the identity body and no Vary", async () => {
  for (const headers of [
    {} as Record<string, string>,
    { "accept-encoding": "identity" },
    { "accept-encoding": "identity;q=0" },
    { "accept-encoding": "br;q=0, gzip;q=0, zstd;q=0" },
  ]) {
    const response = await served(() => html()).get(headers)
    expect(response.headers.has("content-encoding")).toBe(false)
    expect(response.headers.has("vary")).toBe(false)
    expect(await response.text()).toBe(HTML)
  }
})

test("a body under the threshold is not compressed, by content-length or by reading it", async () => {
  const small = "x".repeat(500)
  const read = await served(() => buffered(small)).get({ "accept-encoding": "br" })
  expect(read.headers.has("content-encoding")).toBe(false)
  expect(read.headers.get("content-length")).toBe("500")
  expect(await read.text()).toBe(small)
  const declared = await served(() => html(small, { "content-length": "500" })).get({ "accept-encoding": "br" })
  expect(declared.headers.has("content-encoding")).toBe(false)
  expect(await declared.text()).toBe(small)
  const custom = await served(() => buffered(small), { threshold: 100, encodings: ["gzip"] }).get({
    "accept-encoding": "gzip",
  })
  expect(custom.headers.get("content-encoding")).toBe("gzip")
})

test("an already encoded answer, no-transform, an event stream and a binary type are left alone and get no Vary", async () => {
  const encoded = await served(() => html(HTML, { "content-encoding": "gzip" })).get({ "accept-encoding": "br" })
  expect(encoded.headers.get("content-encoding")).toBe("gzip")
  expect(encoded.headers.has("vary")).toBe(false)
  const transform = await served(() => html(HTML, { "cache-control": "public, no-transform" })).get({
    "accept-encoding": "br",
  })
  expect(transform.headers.has("content-encoding")).toBe(false)
  const sse = await served(() => new Response(HTML, { headers: { "content-type": "text/event-stream" } })).get({
    "accept-encoding": "br",
  })
  expect(sse.headers.has("content-encoding")).toBe(false)
  expect(sse.headers.has("vary")).toBe(false)
  const png = await served(() => new Response(HTML, { headers: { "content-type": "image/png" } })).get({
    "accept-encoding": "br",
  })
  expect(png.headers.has("content-encoding")).toBe(false)
  expect(await png.text()).toBe(HTML)
})

test("JSON and +json types compress, charset parameters do not matter", async () => {
  for (const type of ["application/json", "application/problem+json; charset=utf-8", "image/svg+xml", "text/css"]) {
    const response = await served(() => new Response(HTML, { headers: { "content-type": type } })).get({
      "accept-encoding": "gzip",
    })
    expect(response.headers.get("content-encoding")).toBe("gzip")
  }
})

test("a Range request, a 206, 204 and 304 are never compressed", async () => {
  const ranged = served(() => html())
  const range = await ranged.get({ "accept-encoding": "br", range: "bytes=0-9" })
  expect(range.headers.has("content-encoding")).toBe(false)
  const partial = await served(
    () =>
      new Response("0123456789", {
        status: 206,
        headers: { "content-type": "text/plain", "content-range": "bytes 0-9/5000" },
      }),
  ).get({ "accept-encoding": "br" })
  expect(partial.status).toBe(206)
  expect(partial.headers.has("content-encoding")).toBe(false)
  expect(partial.headers.has("vary")).toBe(false)
  const empty = await served(() => new Response(null, { status: 204 })).get({ "accept-encoding": "br" })
  expect([empty.status, empty.headers.has("content-encoding")]).toEqual([204, false])
})

test("HEAD has the headers of the compressed GET, without a length, and leaves out the ETag it cannot know", async () => {
  const br = { "accept-encoding": "br" }
  const sized = served(() =>
    html(HTML, { "content-length": String(HTML.length), etag: '"abc"', "accept-ranges": "bytes" }),
  )
  const head = await sized.get(br, "HEAD")
  expect(Object.fromEntries(head.headers)).toEqual(Object.fromEntries((await sized.get(br)).headers))
  expect([head.headers.get("etag"), head.headers.get("content-length"), head.body]).toEqual(['"abc-br"', null, null])
  const identity = await sized.get({}, "HEAD")
  expect([identity.headers.get("etag"), identity.headers.get("content-length")]).toEqual(['"abc"', String(HTML.length)])
  const small = await served(() => html("x".repeat(500), { "content-length": "500", etag: '"abc"' })).get(br, "HEAD")
  expect([small.headers.get("etag"), small.headers.get("content-length")]).toEqual(['"abc"', "500"])
  const unsized = (etag: string) => served(() => html(HTML, { etag })).get(br, "HEAD")
  expect((await unsized('"abc"')).headers.has("etag")).toBe(false)
  expect((await unsized('W/"abc"')).headers.get("etag")).toBe('W/"abc"')
  const held = served(() => holdBody(buffered("x", { etag: '"abc"' }), "x"))
  expect((await held.get(br, "HEAD")).headers.has("etag")).toBe(false)
  expect((await held.get(br)).headers.get("etag")).toBe('"abc"')
})

test("a streamed answer stays streamed and arrives compressed chunk by chunk", async () => {
  const chunks = Array.from({ length: 4 }, (_, index) => `<p>${String(index).repeat(600)}</p>`)
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const encode = new TextEncoder()
      controller.enqueue(encode.encode(chunks[0]! + chunks[1]!))
      await gate
      controller.enqueue(encode.encode(chunks[2]!))
      controller.enqueue(encode.encode(chunks[3]!))
      controller.close()
    },
  })
  const response = await served(() => html(body)).get({ "accept-encoding": "br" })
  expect(response.headers.get("content-encoding")).toBe("br")
  const reader = response.body!.getReader()
  const first = await reader.read()
  expect(first.done).toBe(false)
  release()
  const parts = [first.value!]
  for (let part = await reader.read(); !part.done; part = await reader.read()) parts.push(part.value)
  expect(parts.length).toBeGreaterThan(1)
  const whole = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) (whole.set(part, at), (at += part.length))
  expect(new TextDecoder().decode(brotliDecompressSync(whole))).toBe(chunks.join(""))
})

test("a streamed answer whose first chunk is under the threshold reaches the client before the stream ends", async () => {
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(new TextEncoder().encode("<p>shell</p>"))
      await gate
      controller.enqueue(new TextEncoder().encode("<p>rest</p>"))
      controller.close()
    },
  })
  const response = await served(() => html(body)).get({ "accept-encoding": "br" })
  expect(response.headers.get("content-encoding")).toBe("br")
  const reader = response.body!.getReader()
  const first = await reader.read()
  expect(first.done).toBe(false)
  release()
  const parts = [first.value!]
  for (let part = await reader.read(); !part.done; part = await reader.read()) parts.push(part.value)
  const whole = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) (whole.set(part, at), (at += part.length))
  expect(new TextDecoder().decode(brotliDecompressSync(whole))).toBe("<p>shell</p><p>rest</p>")
})

test("a file's If-Match accepts its own tag and the negotiated coding's tag", async () => {
  const file = { size: HTML.length, mtimeMs: 1, etag: '"file"', open: () => HTML }
  const answer = throughPlatform(compressionSteps(OPTIONS), (request) =>
    answerFile(request, file, staticHeaders("index.html", file)),
  )
  const ask = (match: string, method = "GET") =>
    answer(new Request("http://x/", { method, headers: { "accept-encoding": "gzip", "if-match": match } }))
  const match = await ask('"file-gzip"')
  expect(match.status).toBe(200)
  expect(match.headers.get("etag")).toBe('"file-gzip"')
  expect(await text(match, gunzipSync)).toBe(HTML)
  expect((await ask('"file-gzip"', "HEAD")).status).toBe(200)
  for (const tag of ['"file-br"', 'W/"file-gzip"', 'W/"file"', '"old-gzip"', '"old"'])
    expect((await ask(tag)).status).toBe(412)
  expect((await ask('"file"')).status).toBe(200)
  expect((await ask('"file"', "HEAD")).status).toBe(200)
  file.size = 3
  expect((await ask('"file"', "HEAD")).status).toBe(200)
  expect((await ask('"file-gzip"', "HEAD")).status).toBe(200)
})

test("a strong ETag gains -<coding> when compressed; a weak one and an uncompressed answer keep theirs", async () => {
  const strong = await served(() => html(HTML, { etag: '"abc"' })).get({ "accept-encoding": "br" })
  expect(strong.headers.get("etag")).toBe('"abc-br"')
  const weak = await served(() => html(HTML, { etag: 'W/"abc"' })).get({ "accept-encoding": "br" })
  expect(weak.headers.get("etag")).toBe('W/"abc"')
  const plain = await served(() => html(HTML, { etag: '"abc"' })).get({})
  expect(plain.headers.get("etag")).toBe('"abc"')
  const small = await served(() => buffered("tiny", { etag: '"abc"' })).get({ "accept-encoding": "br" })
  expect(small.headers.get("etag")).toBe('"abc"')
})

test("If-None-Match with the compressed form reaches the handler without the suffix, and the 304 carries the compressed form and Vary", async () => {
  const app = served((request) =>
    request.headers.get("if-none-match")?.split(", ").includes('"abc"')
      ? new Response(null, { status: 304, headers: { etag: '"abc"', "cache-control": "max-age=0" } })
      : html(HTML, { etag: '"abc"' }),
  )
  const response = await app.get({ "accept-encoding": "br", "if-none-match": '"abc-br", "other"' })
  expect(response.status).toBe(304)
  expect(response.headers.get("etag")).toBe('"abc-br"')
  expect(response.headers.get("vary")).toBe("Accept-Encoding")
  expect(app.seen[0]!.headers.get("if-none-match")).toBe('"abc-br", "other", "abc"')
  const identity = await app.get({ "accept-encoding": "br", "if-none-match": '"abc"' })
  expect([identity.status, identity.headers.get("etag")]).toEqual([304, '"abc"'])
  const mismatch = await app.get({ "accept-encoding": "gzip", "if-none-match": '"abc-br"' })
  expect(mismatch.status).toBe(200)
})

test("an answer whose headers are immutable and a set-cookie list survive", async () => {
  const response = await served(() => {
    const answer = html()
    answer.headers.append("set-cookie", "a=1")
    answer.headers.append("set-cookie", "b=2")
    return answer
  }).get({ "accept-encoding": "gzip" })
  expect(response.headers.getSetCookie()).toEqual(["a=1", "b=2"])
  expect(response.headers.get("content-encoding")).toBe("gzip")
})

const decoders: Record<CompressCoding, (bytes: Uint8Array) => Uint8Array> = {
  zstd: zstdDecompressSync,
  br: brotliDecompressSync,
  gzip: gunzipSync,
  deflate: inflateSync,
}
const ready = (body: string, headers: Record<string, string> = {}) => markReadyBody(html(body, headers))

test("a whole body is compressed in one call at each coding, decodes to the same bytes and carries its compressed length", async () => {
  for (const [coding, decode] of Object.entries(decoders)) {
    for (const make of [ready, buffered]) {
      const response = await served(() => make(HTML), { threshold: 1024, encodings: [coding as CompressCoding] }).get({
        "accept-encoding": coding,
      })
      expect([coding, response.headers.get("content-encoding")]).toEqual([coding, coding])
      expect(response.headers.get("vary")).toBe("Accept-Encoding")
      const bytes = new Uint8Array(await response.arrayBuffer())
      expect([coding, response.headers.get("content-length")]).toEqual([coding, String(bytes.length)])
      expect(new TextDecoder().decode(decode(bytes))).toBe(HTML)
    }
  }
})

test("a whole body under the threshold is sent identity with its length", async () => {
  const small = "<p>small</p>"
  const response = await served(() => ready(small)).get({ "accept-encoding": "br" })
  expect(response.headers.has("content-encoding")).toBe(false)
  expect(response.headers.get("content-length")).toBe(String(small.length))
  expect(await response.text()).toBe(small)
})

test("a held body under the threshold is the same object, sent without a look at its body or headers", async () => {
  const under = [HTML.slice(0, 100), "x".repeat(1023), "é".repeat(511), new Uint8Array(1023)]
  for (const body of under) {
    const response = holdBody(buffered(""), body)
    for (const name of ["body", "headers"])
      Object.defineProperty(response, name, { get: () => expect.unreachable(`read ${name}`) })
    expect(await served(() => response).get({ "accept-encoding": "br" })).toBe(response)
  }
  for (const body of ["x".repeat(1024), "é".repeat(512), "€".repeat(342)]) {
    const response = await served(() => holdBody(buffered(body), body)).get({ "accept-encoding": "br" })
    expect(response.headers.get("content-encoding")).toBe("br")
    expect(await text(response, brotliDecompressSync)).toBe(body)
  }
})

test("declareLength gives a held body under the threshold its content-length on the same object, and leaves no-transform alone", async () => {
  const answer = async (headers?: Record<string, string>) => {
    const response = holdBody(buffered("é", headers), "é")
    const steps = compressionSteps(OPTIONS, { declareLength: true })
    const sent = await throughPlatform(
      steps,
      () => response,
    )(new Request("http://x/", { headers: { "accept-encoding": "br" } }))
    expect(sent).toBe(response)
    return sent.headers.get("content-length")
  }
  expect(await answer()).toBe("2")
  expect(await answer({ "cache-control": "no-transform" })).toBeNull()
})

test("a whole body above SYNC_COMPRESS_LIMIT goes through the stream encoder and decodes the same", async () => {
  const large = `<p>${"abcdefghij".repeat(Math.ceil(SYNC_COMPRESS_LIMIT / 10))}</p>`
  const response = await served(() => ready(large)).get({ "accept-encoding": "gzip" })
  expect(response.headers.get("content-encoding")).toBe("gzip")
  expect(response.headers.has("content-length")).toBe(false)
  expect(await text(response, gunzipSync)).toBe(large)
})

test("a strong ETag of a whole body gains -<coding>; a Response without either mark takes the stream encoder", async () => {
  const strong = await served(() => ready(HTML, { etag: '"abc"' })).get({ "accept-encoding": "br" })
  expect(strong.headers.get("etag")).toBe('"abc-br"')
  expect(strong.headers.has("content-length")).toBe(true)
  const unmarked = await served(() => html(HTML)).get({ "accept-encoding": "br" })
  expect(unmarked.headers.get("content-encoding")).toBe("br")
  expect(unmarked.headers.has("content-length")).toBe(false)
  expect(await text(unmarked, brotliDecompressSync)).toBe(HTML)
})

test("an equal whole body is compressed once; a body that differs by one byte and another coding are compressed again", async () => {
  const gzip = spyOn(zlib, "gzipSync")
  const brotli = spyOn(zlib, "brotliCompressSync")
  try {
    const page = `<p>${"cached body ".repeat(200)}</p>`
    const get = (body: string, coding: string) => served(() => ready(body)).get({ "accept-encoding": coding })
    const first = await get(page, "gzip")
    const second = await get(page, "gzip")
    expect(gzip).toHaveBeenCalledTimes(1)
    expect(new Uint8Array(await second.arrayBuffer())).toEqual(new Uint8Array(await first.arrayBuffer()))
    expect(await text(await get(page, "gzip"), gunzipSync)).toBe(page)
    expect(gzip).toHaveBeenCalledTimes(1)
    await get(page.replace("cached", "cachod"), "gzip")
    expect(gzip).toHaveBeenCalledTimes(2)
    await get(page, "br")
    await get(page, "br")
    expect(brotli).toHaveBeenCalledTimes(1)
    expect(gzip).toHaveBeenCalledTimes(2)
  } finally {
    gzip.mockRestore()
    brotli.mockRestore()
  }
})

test("packedCache hands back the bytes compressSync gives, keeps one entry per coding and body, and drops the least recently used past either bound", () => {
  let calls = 0
  const compress = (bytes: Uint8Array, coding: CompressCoding) => (calls++, new Uint8Array([coding.length, ...bytes]))
  const body = (n: number) => new Uint8Array([n, n, n])
  const cache = packedCache({ entries: 2, bytes: 100 }, compress)
  cache.get(body(1), "gzip")
  cache.get(body(1), "gzip")
  expect(calls).toBe(1)
  cache.get(body(1), "br")
  expect(calls).toBe(2)
  expect(cache.size).toBe(2)
  cache.get(body(1), "gzip")
  cache.get(body(2), "gzip")
  expect(cache.size).toBe(2)
  expect(calls).toBe(3)
  cache.get(body(1), "gzip")
  expect(calls).toBe(3)
  cache.get(body(1), "br")
  expect(calls).toBe(4)

  const small = packedCache({ entries: 100, bytes: 10 }, compress)
  small.get(body(1), "gzip")
  small.get(body(2), "gzip")
  small.get(body(3), "gzip")
  expect(small.bytes).toBeLessThanOrEqual(10)
  expect(small.size).toBe(2)
  const before = calls
  small.get(body(1), "gzip")
  expect(calls).toBe(before + 1)
})

test("packedCache never stores a body above SYNC_COMPRESS_LIMIT", () => {
  let calls = 0
  const cache = packedCache({ entries: 4, bytes: 1 << 30 }, (bytes) => (calls++, bytes))
  const large = new Uint8Array(SYNC_COMPRESS_LIMIT + 1)
  cache.get(large, "gzip")
  cache.get(large, "gzip")
  expect(calls).toBe(2)
  expect(cache.size).toBe(0)
})

test("the last coding wins and the configured order breaks ties", () => {
  expect(negotiate("gzip, br, br;q=0", ["br", "gzip"])).toBe("gzip")
  expect(negotiate("gzip, br;q=0.001", ["br", "gzip"])).toBe("br")
})
test("whitespace around a coding leaves compression and Vary intact", async () => {
  const response = await served(() => html()).get({ "accept-encoding": "gzip ; q=1." })
  expect(response.headers.get("content-encoding")).toBe("gzip")
  expect(response.headers.get("vary")).toContain("Accept-Encoding")
})
test("a coding with an out-of-range quality is refused", () => {
  expect(negotiate("gzip;q=2", ["gzip"])).toBeUndefined()
})

test("dynamic encoding uses the last weight of a coding", () => {
  expect(negotiate("gzip;q=1;q=0", ["gzip"])).toBeUndefined()
})

test("compression reads decimal weights with spaces and rejects trailing data", () => {
  expect(negotiate("gzip;q=1=extra", ["gzip"])).toBeUndefined()
  expect(negotiate("gzip; q = .00001", ["gzip"])).toBe("gzip")
})

test("replacing a HEAD response for compression cancels the original stream without reading it", async () => {
  for (const headers of [{}, { "content-length": "4096" }] as Record<string, string>[]) {
    let pulls = 0
    let cancelled = 0
    const source = new ReadableStream<Uint8Array>(
      {
        pull() {
          pulls++
        },
        cancel() {
          cancelled++
          return Promise.reject(new Error("producer cleanup failed"))
        },
      },
      { highWaterMark: 0 },
    )
    const response = await served(() => html(source, headers)).get({ "accept-encoding": "gzip" }, "HEAD")
    expect(response.body).toBeNull()
    expect([pulls, cancelled]).toEqual([0, 1])
  }
})

test("a separator between validators cannot match a comma inside a compressed ETag", async () => {
  const app = served(() => new Response(null, { status: 304, headers: { etag: '","' } }))
  const response = await app.get({ "accept-encoding": "gzip", "if-none-match": '"other",",-gzip"' })
  expect(response.headers.get("etag")).toBe('",-gzip"')
})

test("a failed source closes the gzip encoder and releases its reader", async () => {
  const destroy = spyOn(zlib.Gzip.prototype, "destroy")
  try {
    const failure = new Error("source failed")
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(failure)
      },
    })
    const response = await served(() => html(body)).get({ "accept-encoding": "gzip" })
    await expect(response.body!.getReader().read()).rejects.toBe(failure)
    expect(destroy).toHaveBeenCalled()
    expect(body.locked).toBe(false)
  } finally {
    destroy.mockRestore()
  }
})

test("cancelling compressed output releases a pending source read", async () => {
  const started = Promise.withResolvers<void>()
  const reasons: unknown[] = []
  const body = new ReadableStream<Uint8Array>(
    {
      pull() {
        started.resolve()
      },
      cancel(reason) {
        reasons.push(reason)
      },
    },
    { highWaterMark: 0 },
  )
  const response = await served(() => html(body)).get({ "accept-encoding": "gzip" })
  const reader = response.body!.getReader()
  const pending = reader.read()
  await started.promise
  await reader.cancel("client closed")
  expect((await pending).done).toBe(true)
  expect(reasons).toEqual(["client closed"])
  expect(body.locked).toBe(false)
})

test("a producer error reaches a stalled gzip consumer before its next read", async () => {
  const gzip = spyOn(zlib, "createGzip")
  let source!: ReadableStreamDefaultController<Uint8Array>
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      source = controller
    },
  })
  try {
    const response = await served(() => html(body)).get({ "accept-encoding": "gzip" })
    const reader = response.body!.getReader()
    const encoder = gzip.mock.results[0]!.value as ReturnType<typeof zlib.createGzip>
    const queued = Promise.withResolvers<void>()
    encoder.once("data", () => queued.resolve())
    source.enqueue(new TextEncoder().encode(HTML))
    await queued.promise
    const failure = new Error("producer failed under backpressure")
    source.error(failure)
    await expect(reader.closed).rejects.toBe(failure)
    expect(encoder.destroyed).toBe(true)
    expect(body.locked).toBe(false)
  } finally {
    gzip.mockRestore()
  }
}, 2000)

const CODINGS = ["gzip", "deflate", "br", "zstd"] as const
const ENCODERS = {
  gzip: "createGzip",
  deflate: "createDeflate",
  br: "createBrotliCompress",
  zstd: "createZstdCompress",
} as const
const anyCoding = { threshold: 1024, encodings: [...CODINGS] }
const row = (index: number) => `{"id":${index},"title":"Row number ${index}"}\n`
const rows = (count: number) => Array.from({ length: count }, (_, index) => row(index)).join("")

/** A body that gives one chunk per read and asks its source for none ahead. */
const pulled = (pull: (controller: ReadableStreamDefaultController<Uint8Array>) => void | Promise<void>) =>
  new ReadableStream<Uint8Array>({ pull }, { highWaterMark: 0 })

async function encoded(body: ReadableStream<Uint8Array>, coding: CompressCoding) {
  const create = zlib[ENCODERS[coding]] as () => zlib.Gzip
  const calls = { writes: [] as unknown[], flushes: 0, encoder: undefined as zlib.Gzip | undefined }
  const made = spyOn(zlib, ENCODERS[coding]).mockImplementation(((...options: []) => {
    const encoder = (calls.encoder = create(...options))
    const { write, flush } = encoder
    encoder.write = ((chunk: unknown, ...rest: unknown[]) => {
      if (chunk instanceof Uint8Array && chunk.length) calls.writes.push(chunk)
      return Reflect.apply(write, encoder, [chunk, ...rest])
    }) as typeof write
    encoder.flush = ((...rest: unknown[]) => {
      calls.flushes++
      return Reflect.apply(flush, encoder, rest)
    }) as typeof flush
    return encoder
  }) as never)
  try {
    return { response: await served(() => html(body), anyCoding).get({ "accept-encoding": coding }), calls }
  } finally {
    made.mockRestore()
  }
}

test("small chunks that are ready together are flushed together, at each coding", async () => {
  const clock = spyOn(performance, "now").mockReturnValue(0)
  try {
    for (const coding of CODINGS) {
      let index = 0
      const body = pulled((controller) =>
        index < 1000 ? controller.enqueue(new TextEncoder().encode(row(index++))) : controller.close(),
      )
      const { response, calls } = await encoded(body, coding)
      expect(await text(response, decoders[coding])).toBe(rows(1000))
      expect(calls.flushes).toBeLessThan(20)
    }
  } finally {
    clock.mockRestore()
  }
})

test("a source that takes long for each chunk is not read ahead by more than one chunk per flush", async () => {
  let now = 0
  const clock = spyOn(performance, "now").mockImplementation(() => now)
  try {
    let index = 0
    const body = pulled((controller) => {
      now += 1
      if (index < 40) controller.enqueue(new TextEncoder().encode(row(index++)))
      else controller.close()
    })
    const { response, calls } = await encoded(body, "br")
    expect(await text(response, brotliDecompressSync)).toBe(rows(40))
    expect(calls.flushes).toBeGreaterThanOrEqual(40)
  } finally {
    clock.mockRestore()
  }
})

const soFar: Record<CompressCoding, (bytes: Uint8Array) => Uint8Array> = {
  gzip: (bytes) => gunzipSync(bytes, { finishFlush: zlib.constants.Z_SYNC_FLUSH }),
  deflate: (bytes) => inflateSync(bytes, { finishFlush: zlib.constants.Z_SYNC_FLUSH }),
  br: (bytes) => brotliDecompressSync(bytes, { finishFlush: zlib.constants.BROTLI_OPERATION_FLUSH }),
  zstd: (bytes) => zstdDecompressSync(bytes, { finishFlush: zlib.constants.ZSTD_e_flush }),
}

test("a chunk that comes alone can be decoded before the next one exists, and the read left waiting gets that one", async () => {
  for (const coding of CODINGS) {
    let give!: (chunk: string) => void
    let waiting = Promise.withResolvers<void>()
    const body = pulled(async (controller) => {
      const chunk = new Promise<string>((resolve) => (give = resolve))
      waiting.resolve()
      controller.enqueue(new TextEncoder().encode(await chunk))
    })
    const { response, calls } = await encoded(body, coding)
    const reader = response.body!.getReader()
    const parts: Uint8Array[] = []
    for (let index = 0; index < 5; index++) {
      await waiting.promise
      waiting = Promise.withResolvers<void>()
      give(row(index))
      let decoded = ""
      while (decoded !== rows(index + 1)) {
        const part = await reader.read()
        expect(part.done).toBe(false)
        parts.push(part.value!)
        decoded = new TextDecoder().decode(soFar[coding](Buffer.concat(parts)))
      }
      expect(calls.writes).toHaveLength(index + 1)
    }
    await reader.cancel()
    expect(body.locked).toBe(false)
  }
})

test("a source that writes each chunk into the same memory is sent as it was at each read", async () => {
  const shared = new Uint8Array(20_000)
  const sizes = [40, 40, 20_000, 40, 9_000, 40, 2_500, 2_500, 40]
  let index = 0
  const body = pulled((controller) => {
    if (index === sizes.length) return controller.close()
    controller.enqueue(shared.subarray(0, sizes[index]!).fill(97 + index))
    index++
  })
  const { response } = await encoded(body, "gzip")
  const expected = sizes.map((size, at) => String.fromCharCode(97 + at).repeat(size)).join("")
  expect(await text(response, gunzipSync)).toBe(expected)
})

test("a chunk larger than what is gathered goes to the encoder as it is", async () => {
  const large = new Uint8Array(100_000).fill(97)
  const chunks = [new TextEncoder().encode("before"), large, new TextEncoder().encode("after")]
  const body = pulled((controller) => {
    const chunk = chunks.shift()
    if (chunk) controller.enqueue(chunk)
    else controller.close()
  })
  const { response, calls } = await encoded(body, "gzip")
  expect(await text(response, gunzipSync)).toBe(`before${"a".repeat(100_000)}after`)
  expect(calls.writes).toContain(large)
})

test("the chunks read before a failure arrive before it for a client that reads on", async () => {
  const failure = new Error("source failed")
  let index = 0
  const body = pulled((controller) => {
    if (index === 500) throw failure
    controller.enqueue(new TextEncoder().encode(row(index++)))
  })
  const { response } = await encoded(body, "gzip")
  const reader = response.body!.getReader()
  const parts: Uint8Array[] = []
  const all = async () => {
    for (let part = await reader.read(); !part.done; part = await reader.read()) parts.push(part.value)
  }
  await expect(all()).rejects.toBe(failure)
  expect(new TextDecoder().decode(soFar.gzip(Buffer.concat(parts)))).toBe(rows(500))
  expect(body.locked).toBe(false)
})

/** Bodies that fail while chunks read from them wait for a client that has stopped reading. */
const FAILING: Array<[string, (failure: Error) => { body: ReadableStream<Uint8Array>; fail(): void }]> = [
  [
    "during a pending read ahead",
    (failure) => {
      let source!: ReadableStreamDefaultController<Uint8Array>
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          source = controller
          for (let index = 0; index < 2; index++) controller.enqueue(new TextEncoder().encode(row(index)))
        },
      })
      return { body, fail: () => source.error(failure) }
    },
  ],
  [
    "during a flush whose output fills the queue",
    (failure) => {
      let reads = 0
      const body = pulled((controller) => {
        if (reads++ > 0) throw failure
        controller.enqueue(new TextEncoder().encode(row(0)))
      })
      return { body, fail: () => {} }
    },
  ],
]

for (const [when, make] of FAILING) {
  test(`a source that fails ${when} ends the stream without a further read`, async () => {
    for (const coding of CODINGS) {
      const failure = new Error("source failed")
      const { body, fail } = make(failure)
      const { response, calls } = await encoded(body, coding)
      const reader = response.body!.getReader()
      await Bun.sleep(5)
      fail()
      await expect(reader.closed).rejects.toBe(failure)
      expect(calls.encoder!.destroyed).toBe(true)
      expect(body.locked).toBe(false)
    }
  }, 2000)

  test(`a source that fails ${when} closes the response of a stalled node client`, async () => {
    for (const coding of CODINGS) {
      const { body, fail } = make(new Error("source failed"))
      const { response, calls } = await encoded(body, coding)
      const res = new Writable({ highWaterMark: 1, write() {} })
      const closed = Promise.withResolvers<void>()
      res.on("close", () => closed.resolve())
      const logged = spyOn(console, "error").mockImplementation(() => {})
      try {
        const sent = writeNodeBody(res, response.body!)
        await Bun.sleep(5)
        fail()
        await closed.promise
        await sent
      } finally {
        logged.mockRestore()
      }
      expect(calls.encoder!.destroyed).toBe(true)
      expect(body.locked).toBe(false)
    }
  }, 2000)
}

test("cancelling right after the source failed does not reject", async () => {
  const failed = Promise.withResolvers<void>()
  let reads = 0
  const body = pulled((controller) => {
    if (reads++ === 0) return controller.enqueue(new TextEncoder().encode(row(0)))
    failed.resolve()
    throw new Error("source failed")
  })
  const { response } = await encoded(body, "gzip")
  await failed.promise
  await new Promise<void>((resolve) => queueMicrotask(resolve))
  await response.body!.cancel()
  expect(body.locked).toBe(false)
})

test("cancelling while chunks are gathered stops the source and releases it", async () => {
  const reasons: unknown[] = []
  let reads = 0
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        reads++
        controller.enqueue(new TextEncoder().encode(row(reads)))
      },
      cancel(reason) {
        reasons.push(reason)
      },
    },
    { highWaterMark: 0 },
  )
  const { response } = await encoded(body, "gzip")
  const reader = response.body!.getReader()
  await reader.read()
  await reader.cancel("client closed")
  const before = reads
  await new Promise((resolve) => setImmediate(resolve))
  expect(reads).toBe(before)
  expect(reasons).toEqual(["client closed"])
  expect(body.locked).toBe(false)
})
