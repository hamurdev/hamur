import { afterAll, beforeAll, expect, spyOn, test } from "bun:test"
import { mkdtemp, rename, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import * as zlib from "node:zlib"
import { brotliDecompressSync, gunzipSync, inflateSync, zstdDecompressSync } from "node:zlib"
import { createApp, type FakeApp } from "../../../../tests/utils/app.ts"
import { build } from "../build/build.ts"
import { createContext } from "../build/context.ts"
import { throughPlatform } from "../runtime/handler/platform-steps.ts"
import { servePublic, type StaticFile } from "../shared/static.ts"
import { compressionSteps, keptFiles } from "./encode.ts"
import { publicAssets } from "./public-assets.ts"
import { diskFiles } from "./static-files.ts"

const OPTIONS = { threshold: 1024, encodings: ["zstd" as const, "br" as const, "gzip" as const] }
const LIMITS = { file: 10_000, bytes: 100_000, reading: 20_000 }
const BODY = "const answer = 42;\n".repeat(200)
const decoded = (bytes: Uint8Array) => new TextDecoder().decode(bytes)
const DEFINE_CONFIG = JSON.stringify(join(import.meta.dir, "../config/use.ts"))

let clock: ReturnType<typeof spyOn<DateConstructor, "now">>
beforeAll(() => {
  // Files written by a test count as settled.
  const now = Date.now
  clock = spyOn(Date, "now").mockImplementation(() => now() + 60_000)
})
afterAll(() => clock.mockRestore())

function source(text = BODY) {
  const bytes = new TextEncoder().encode(text)
  let reads = 0
  return {
    file: (path = "/a.js", version = "1") => ({ path, version, size: bytes.length }),
    read: async () => {
      reads++
      return bytes.slice().buffer
    },
    get reads() {
      return reads
    },
  }
}

test("a file is compressed once for requests at the same time and after, in each coding", async () => {
  const kept = keptFiles(LIMITS)
  const a = source()
  for (const [coding, decode] of [
    ["br", brotliDecompressSync],
    ["gzip", gunzipSync],
    ["deflate", inflateSync],
    ["zstd", zstdDecompressSync],
  ] as const) {
    const before = a.reads
    const all = await Promise.all(Array.from({ length: 20 }, async () => kept.get(a.file(), coding, a.read)))
    expect(a.reads - before).toBe(1)
    for (const body of all) expect(body).toBe(all[0]!)
    expect(decoded(decode(all[0]!))).toBe(BODY)
    expect(kept.get(a.file(), coding, a.read)).toBe(all[0]!)
    expect(a.reads - before).toBe(1)
  }
  expect(kept.size).toBe(4)
})

test("another version of a file is compressed again and takes the place of the old one", async () => {
  const kept = keptFiles(LIMITS)
  const old = source("a".repeat(2000))
  const next = source("b".repeat(2000))
  await kept.get(old.file("/a.js", "1"), "gzip", old.read)
  const body = await kept.get(next.file("/a.js", "2"), "gzip", next.read)
  expect(decoded(gunzipSync(body!))).toBe("b".repeat(2000))
  expect(kept.size).toBe(1)
})

test("the kept bytes stay within their limit, the least recently used going first", async () => {
  const a = source()
  const one = zlib.gzipSync(BODY).byteLength + "gzip:/0.js".length * 2
  const kept = keptFiles({ ...LIMITS, bytes: one * 3 })
  const ask = async (name: number) => kept.get(a.file(`/${name}.js`), "gzip", a.read)
  for (const name of [0, 1, 2, 0, 3]) await ask(name)
  expect([kept.size, a.reads]).toEqual([3, 4])
  expect(kept.bytes).toBeLessThanOrEqual(one * 3)
  await ask(0)
  expect(a.reads).toBe(4)
  await ask(1)
  expect(a.reads).toBe(5)
})

test("a file above the size limit, or past the bytes compressed at once, is left to the caller", async () => {
  const big = source("x".repeat(LIMITS.file + 1))
  expect(keptFiles(LIMITS).get(big.file(), "gzip", big.read)).toBeUndefined()
  const kept = keptFiles({ ...LIMITS, reading: BODY.length })
  const a = source()
  const first = kept.get(a.file("/a.js"), "gzip", a.read)
  expect(kept.get(a.file("/b.js"), "gzip", a.read)).toBeUndefined()
  await first
  expect(await kept.get(a.file("/b.js"), "gzip", a.read)).toBeDefined()
  expect([big.reads, a.reads]).toEqual([0, 2])
})

test("a failed read reaches its own request only, and nothing of it is kept", async () => {
  const kept = keptFiles(LIMITS)
  const a = source()
  const gone = () => Promise.reject(new Error("gone"))
  const leader = kept.get(a.file(), "gzip", gone)
  const waiter = kept.get(a.file(), "gzip", a.read)
  await expect(Promise.resolve(leader)).rejects.toThrow("gone")
  expect(await waiter).toBeUndefined()
  expect([kept.size, kept.bytes]).toEqual([0, 0])
  expect(await kept.get(a.file(), "gzip", a.read)).toBeDefined()
})

test("a read of another length than the file had is answered and not kept", async () => {
  const kept = keptFiles(LIMITS)
  const a = source()
  const body = await kept.get({ ...a.file(), size: BODY.length + 1 }, "gzip", a.read)
  expect(decoded(gunzipSync(body!))).toBe(BODY)
  expect(kept.size).toBe(0)
})

async function served(files: Record<string, string>) {
  const root = await mkdtemp(join(tmpdir(), "hamur-kept-"))
  await Bun.write(join(root, "server/index.mjs"), "")
  for (const [path, text] of Object.entries(files)) await Bun.write(join(root, "public", path), text)
  await Bun.write(join(root, "server/public-assets.json"), JSON.stringify(await publicAssets(join(root, "public"))))
  let opened = 0
  const disk = diskFiles(pathToFileURL(join(root, "server/index.mjs")).href, "_hamur/", (file, _size, range) =>
    range ? Bun.file(file).slice(range.start, range.end + 1) : Bun.file(file),
  )
  const read = async (path: string): Promise<StaticFile | undefined> => {
    const file = await disk.read(path)
    return (
      file && {
        ...file,
        open: (range) => {
          opened++
          return file.open(range)
        },
      }
    )
  }
  const answer = throughPlatform(compressionSteps(OPTIONS), async (request) => {
    const response = (await servePublic(request, { ...disk, read }))!
    if (request.headers.has("x-private")) response.headers.set("cache-control", "private")
    return response
  })
  return {
    root,
    opened: () => opened,
    ask: (path: string, headers: Record<string, string> = { "accept-encoding": "gzip" }, method = "GET") =>
      answer(new Request(`http://localhost/${path}`, { method, headers })),
    cleanup: () => rm(root, { recursive: true, force: true }),
  }
}

test("a public file replaced while the server runs is never answered from its old compressed copy", async () => {
  const app = await served({ "a.js": "a".repeat(2000) })
  try {
    const text = async () => decoded(gunzipSync(new Uint8Array(await (await app.ask("a.js")).arrayBuffer())))
    expect(await text()).toBe("a".repeat(2000))
    expect(await text()).toBe("a".repeat(2000))
    await writeFile(join(app.root, "next"), "b".repeat(2000))
    await rename(join(app.root, "next"), join(app.root, "public/a.js"))
    expect(await text()).toBe("b".repeat(2000))
    await Bun.sleep(20)
    await writeFile(join(app.root, "public/a.js"), "c".repeat(2000))
    expect(await text()).toBe("c".repeat(2000))
  } finally {
    await app.cleanup()
  }
})

test("the answer from a kept copy has the headers of the streamed one and its length", async () => {
  const app = await served({ "a.js": BODY, "small.js": "1", "font.woff2": BODY })
  try {
    const first = await app.ask("a.js")
    const bytes = new Uint8Array(await first.arrayBuffer())
    const etag = (await app.ask("a.js", {})).headers.get("etag")!
    expect(first.headers.get("etag")).toBe(`${etag.slice(0, -1)}-gzip"`)
    expect(first.headers.get("vary")).toBe("Accept-Encoding")
    expect(first.headers.get("content-encoding")).toBe("gzip")
    expect(first.headers.get("content-length")).toBe(String(bytes.length))
    expect(first.headers.has("accept-ranges")).toBe(false)
    expect(first.headers.get("cache-control")).toBe("max-age=0, must-revalidate")
    expect(decoded(gunzipSync(bytes))).toBe(BODY)
    const second = await app.ask("a.js")
    expect(new Uint8Array(await second.arrayBuffer())).toEqual(bytes)
    expect([...second.headers]).toEqual([...first.headers])

    const head = await app.ask("a.js", { "accept-encoding": "gzip" }, "HEAD")
    expect([head.headers.get("etag"), head.headers.get("content-length")]).toEqual([first.headers.get("etag"), null])
    const fresh = await app.ask("a.js", { "accept-encoding": "gzip", "if-none-match": first.headers.get("etag")! })
    expect([fresh.status, fresh.headers.get("etag")]).toEqual([304, first.headers.get("etag")])
    expect((await app.ask("a.js", { "accept-encoding": "gzip", "if-match": '"old-gzip"' })).status).toBe(412)
    const range = await app.ask("a.js", { "accept-encoding": "gzip", range: "bytes=0-4" })
    expect([range.status, range.headers.get("content-encoding"), await range.text()]).toEqual([206, null, "const"])
    const identity = await app.ask("a.js", { "accept-encoding": "identity" })
    expect([identity.headers.get("content-encoding"), await identity.text()]).toEqual([null, BODY])
    for (const path of ["small.js", "font.woff2"])
      expect((await app.ask(path)).headers.get("content-encoding")).toBeNull()
  } finally {
    await app.cleanup()
  }
})

test("a private answer and a file changed just now are compressed for their own request", async () => {
  const app = await served({ "a.js": BODY })
  try {
    for (let i = 0; i < 2; i++) {
      const response = await app.ask("a.js", { "accept-encoding": "gzip", "x-private": "1" })
      expect(response.headers.has("content-length")).toBe(false)
      expect(decoded(gunzipSync(new Uint8Array(await response.arrayBuffer())))).toBe(BODY)
    }
    clock.mockImplementationOnce(() => 0)
    const response = await app.ask("a.js")
    expect(response.headers.has("content-length")).toBe(false)
    expect(decoded(gunzipSync(new Uint8Array(await response.arrayBuffer())))).toBe(BODY)
    expect((await app.ask("a.js")).headers.has("content-length")).toBe(true)
  } finally {
    await app.cleanup()
  }
})

test("a built bun server answers a public file from its kept copy", async () => {
  const config = `import { defineConfig } from ${DEFINE_CONFIG}\nexport default defineConfig(() => ({ framework: "fake" }));`
  const app: FakeApp = await createApp(
    { "app/pages/index.ts": `export default () => "<h1>home</h1>";`, "public/kept.js": BODY },
    config,
  )
  try {
    await build(await createContext({ rootDir: app.root, overrides: { preset: "bun" } }))
    const server = (await import(join(app.root, ".output/server/index.mjs"))).default
    for (let i = 0; i < 2; i++) {
      const response: Response = await server.fetch(
        new Request("http://localhost/kept.js", { headers: { "accept-encoding": "br" } }),
      )
      const bytes = new Uint8Array(await response.arrayBuffer())
      expect(response.headers.get("content-length")).toBe(String(bytes.length))
      expect(decoded(brotliDecompressSync(bytes))).toBe(BODY)
    }
  } finally {
    await app.cleanup()
  }
}, 60_000)
