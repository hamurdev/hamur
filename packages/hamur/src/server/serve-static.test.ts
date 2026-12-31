import { CDN_CACHE_HEADERS } from "../shared/shells.ts"
import { afterAll, describe, expect, test } from "bun:test"
import { isHamurError } from "../app/error.ts"
import { createEvent } from "./event.ts"
import { eventHandler, runHandler } from "./handler.ts"
import { serveStatic, type ServeStaticOptions } from "./serve-static.ts"
import { entriesSource, mountAssets } from "./storage/drivers/assets.ts"
import { memoryDriver } from "./storage/drivers/memory.ts"
import { mountStorage, unmountStorage, useStorage, type Storage } from "./storage/index.ts"

const encode = (text: string) => new TextEncoder().encode(text)

function over(storage: Storage, extra: Partial<ServeStaticOptions> = {}): ServeStaticOptions {
  return {
    getMeta: async (id) => ((await storage.hasItem(id)) ? await storage.getMeta(id) : undefined),
    getContents: async (id) => (await storage.getItemRaw(id))!,
    ...extra,
  }
}

function ask(path: string, options: ServeStaticOptions, headers: Record<string, string> = {}, method = "GET") {
  const segments = path.split("/").filter(Boolean).map(decodeURIComponent)
  const event = createEvent(new Request(`http://localhost/files${path}`, { method, headers }), {
    params: segments.length ? { path: segments } : {},
  })
  return serveStatic(event, options)
}

const failures = [
  [416, "range", "bytes=8-"],
  [412, "if-match", '"other"'],
] as const

test.each(failures)("serveStatic keeps application headers on a %i", async (status, field, condition) => {
  const lifetimes = new Headers({ "x-accel-expires": "60", expires: "Thu, 01 Jan 2037 00:00:00 GMT" })
  for (const name of ["cache-control", ...CDN_CACHE_HEADERS]) lifetimes.set(name, "public, max-age=60")
  const ask = (own: boolean) =>
    runHandler(
      eventHandler((event) => {
        for (const [name, value] of lifetimes) event.response.headers.set(name, value)
        event.response.headers.set("x-site", "one")
        event.response.headers.append("set-cookie", "a=1")
        event.response.headers.append("set-cookie", "b=2")
        if (own) return new Response(null, { status })
        return serveStatic(event, { getMeta: () => ({ size: 4, etag: '"file"' }), getContents: () => "file" })
      }),
      createEvent(new Request("http://localhost/files/a", { headers: { [field]: condition } }), {
        params: { path: ["a"] },
      }),
    )
  const own = await ask(true)
  expect(own.status).toBe(status)
  for (const [name, value] of lifetimes) expect(own.headers.get(name)).toBe(value)
  const file = await ask(false)
  expect(file.status).toBe(status)
  expect(file.headers.get("x-site")).toBe("one")
  expect(file.headers.getSetCookie()).toEqual(["a=1", "b=2"])
  for (const name of lifetimes.keys()) expect(file.headers.has(name), name).toBe(false)
})

afterAll(() => unmountStorage("serve-static-memory"))

describe("over a useStorage memory mount", () => {
  mountStorage("serve-static-memory", memoryDriver())
  const storage = useStorage("serve-static-memory")
  const options = over(storage)

  test("answers 200 with ETag and Content-Length, HEAD without a body, a miss as undefined", async () => {
    await storage.setItemRaw("docs/a.txt", encode("hello world"))
    const response = (await ask("/docs/a.txt", options))!
    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8")
    expect(response.headers.get("content-length")).toBe("11")
    expect(response.headers.get("etag")).toBeTruthy()
    expect(await response.text()).toBe("hello world")
    const head = (await ask("/docs/a.txt", options, {}, "HEAD"))!
    expect(head.status).toBe(200)
    expect(head.headers.get("content-length")).toBe("11")
    expect(await head.text()).toBe("")
    expect(await ask("/docs/none.txt", options)).toBeUndefined()
  })

  test("answers 304 on If-None-Match and on If-Modified-Since, and 206 or 416 for a Range", async () => {
    await storage.setItemRaw("b.txt", encode("0123456789"))
    const first = (await ask("/b.txt", options))!
    const etag = first.headers.get("etag")!
    expect((await ask("/b.txt", options, { "if-none-match": etag }))!.status).toBe(304)
    const partial = (await ask("/b.txt", options, { range: "bytes=2-4" }))!
    expect(partial.status).toBe(206)
    expect(partial.headers.get("content-range")).toBe("bytes 2-4/10")
    expect(await partial.text()).toBe("234")
    expect((await ask("/b.txt", options, { range: "bytes=50-" }))!.status).toBe(416)
    const modified = first.headers.get("last-modified")
    if (modified) expect((await ask("/b.txt", options, { "if-modified-since": modified }))!.status).toBe(304)
  })

  test("the cache-control the handler set on event.response is the answer's, else the default", async () => {
    await storage.setItemRaw("c.txt", encode("kept"))
    const answer = (cacheControl?: string) =>
      runHandler(
        eventHandler((event) => {
          if (cacheControl) event.response.headers.set("cache-control", cacheControl)
          return serveStatic(event, options)
        }),
        createEvent(new Request("http://localhost/files/c.txt"), { params: { path: ["c.txt"] } }),
      )
    expect((await answer("public, max-age=60")).headers.get("cache-control")).toBe("public, max-age=60")
    expect((await answer()).headers.get("cache-control")).toBe("max-age=0, must-revalidate")
  })

  test("a directory id answers its index name", async () => {
    await storage.setItemRaw("site/index.html", encode("<p>home</p>"))
    const response = (await ask("/site", options))!
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8")
    expect(await response.text()).toBe("<p>home</p>")
  })

  test("an index name is appended to the id as it is", async () => {
    await storage.setItemRaw("about.html", encode("<p>about</p>"))
    const response = (await ask("/about", over(storage, { indexNames: ["/index.html", ".html"] })))!
    expect(await response.text()).toBe("<p>about</p>")
  })

  test("fallthrough false makes a miss, a refused path and another method an error", async () => {
    const strict = over(storage, { fallthrough: false })
    const miss = await ask("/missing.txt", strict).catch((error) => error)
    expect(isHamurError(miss) && miss.status).toBe(404)
    const unsafe = await ask("/%2e%2e/etc", strict).catch((error) => error)
    expect(isHamurError(unsafe) && unsafe.status).toBe(404)
    const posted = await ask("/b.txt", strict, {}, "POST").catch((error) => error)
    expect(isHamurError(posted) && posted.status).toBe(405)
    expect(await ask("/b.txt", options, {}, "POST")).toBeUndefined()
  })
})

describe("over server assets", () => {
  const storage = mountAssets(
    "assets:serve-static",
    entriesSource({ "pub:note.txt": async () => encode("asset text"), "pub:data.json": async () => encode('{"a":1}') }),
  )
  const options = over(storage)

  test("answers a file with its type, ETag and a Range", async () => {
    const response = (await ask("/pub/data.json", options))!
    expect(response.headers.get("content-type")).toBe("application/json; charset=utf-8")
    expect(await response.text()).toBe('{"a":1}')
    const etag = response.headers.get("etag")!
    expect((await ask("/pub/data.json", options, { "if-none-match": etag }))!.status).toBe(304)
    const partial = (await ask("/pub/note.txt", options, { range: "bytes=-4" }))!
    expect(partial.status).toBe(206)
    expect(await partial.text()).toBe("text")
  })

  test("without etag and mtime the ETag is the contents' hash, so a same-size change is never a 304", async () => {
    let contents = "aaaa"
    const bare: ServeStaticOptions = { getMeta: () => ({ size: 4 }), getContents: () => contents }
    const first = (await ask("/x", bare))!
    const etag = first.headers.get("etag")!
    expect(etag).toMatch(/^"[0-9a-f]{32}"$/)
    expect(first.headers.get("last-modified")).toBeNull()
    expect((await ask("/x", bare, { "if-unmodified-since": new Date(-1000).toUTCString() }))!.status).toBe(200)
    expect((await ask("/x", bare, { "if-none-match": etag }))!.status).toBe(304)
    contents = "bbbb"
    const stale = (await ask("/x", bare, { "if-none-match": etag, "if-modified-since": new Date().toUTCString() }))!
    expect(stale.status).toBe(200)
    expect(await stale.text()).toBe("bbbb")
  })

  test("Last-Modified accepts a Date or milliseconds, including the epoch", async () => {
    for (const mtime of [0, new Date(0), new Date(12345), 12345]) {
      const options = { getMeta: () => ({ size: 3, mtime }), getContents: () => "abc" }
      const response = (await ask("/x", options))!
      expect(response.headers.get("last-modified")).toBe(new Date(mtime).toUTCString())
      expect(response.headers.get("etag")).toBeTruthy()
    }
  })

  test("a driver returning an ISO timestamp produces a valid Last-Modified", async () => {
    const options = {
      getMeta: () => JSON.parse('{"size":3,"mtime":"2026-10-10T00:00:00.000Z"}'),
      getContents: () => "abc",
    }
    expect((await ask("/x", options))!.headers.get("last-modified")).toBe("Sat, 10 Oct 2026 00:00:00 GMT")
  })

  test("unusable modification times fall back to the contents' tag", async () => {
    for (const mtime of [new Date(NaN), NaN, Infinity, 1e20, "bad" as unknown as number]) {
      const options = { getMeta: () => ({ size: 3, mtime }), getContents: () => "abc" }
      const response = (await ask("/x", options))!
      expect(response.headers.has("last-modified")).toBe(false)
      expect(response.headers.get("etag")).toMatch(/^"[0-9a-f]{32}"$/)
    }
  })

  test("meta overrides the type, sets Last-Modified and sends stored-compressed contents whole", async () => {
    const when = Date.UTC(2026, 0, 2, 3, 4, 5)
    const custom: ServeStaticOptions = {
      getMeta: () => ({ size: 3, mtime: when, etag: '"v1"', type: "application/x-demo", encoding: "gzip" }),
      getContents: () => new Uint8Array([1, 2, 3]),
    }
    const stale = {
      "if-unmodified-since": new Date(when - 1000).toUTCString(),
      "if-modified-since": new Date(when).toUTCString(),
    }
    expect((await ask("/x", custom, stale))!.status).toBe(412)
    const response = (await ask("/x", custom, { range: "bytes=0-0" }))!
    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toBe("application/x-demo")
    expect(response.headers.get("content-encoding")).toBe("gzip")
    expect(response.headers.get("last-modified")).toBe("Fri, 02 Jan 2026 03:04:05 GMT")
    expect(response.headers.get("etag")).toBe('"v1"')
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]))
    expect((await ask("/x", custom, { "if-modified-since": "2030-01-01" }))!.status).toBe(200)
    expect((await ask("/x", custom, { "if-modified-since": "Fri, 02 Jan 2026 03:04:05 GMT" }))!.status).toBe(304)
  })
})
