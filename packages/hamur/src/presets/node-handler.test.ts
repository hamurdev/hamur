import { getEventListeners, once } from "node:events"
import { readdir, readFile } from "node:fs/promises"
import { join } from "node:path"
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { IncomingMessage, ServerResponse } from "node:http"
import { createApp, serveOutput, type ServedOutput, type FakeApp } from "../../../../tests/utils/app.ts"
import { build } from "../build/build.ts"
import { createContext } from "../build/context.ts"
import { afterSent } from "../runtime/handler/response.ts"
import { endRequest } from "../server/after.ts"
import { createEvent, eventInternals } from "../server/event.ts"
import { fromNodeHandler, type NodeNext } from "../server/node-handler.ts"

const DEFINE_CONFIG = JSON.stringify(join(import.meta.dir, "../config/use.ts"))

const BUILD_TIMEOUT = 120_000
const apps: FakeApp[] = []

afterAll(() => Promise.all(apps.map((app) => app.cleanup())))

const event = (url: string, init: RequestInit = {}) => createEvent(new Request(url, init), { address: "203.0.113.9" })

describe("fromNodeHandler over a Hamur event", () => {
  test("req carries the method, path and query, lower-cased headers, version and remote address", async () => {
    let seen: Record<string, unknown> = {}
    const answer = await fromNodeHandler((req, res) => {
      seen = {
        method: req.method,
        url: req.url,
        headers: req.headers,
        version: req.httpVersion,
        remote: req.socket.remoteAddress,
      }
      res.end("ok")
    })(event("http://example.test/a/b?x=1&y=2", { headers: { "X-Custom": "Yes" } }))
    expect(await answer?.text()).toBe("ok")
    expect(seen).toMatchObject({ method: "GET", url: "/a/b?x=1&y=2", version: "1.1", remote: "203.0.113.9" })
    expect((seen.headers as Record<string, string>)["x-custom"]).toBe("Yes")
    expect((seen.headers as Record<string, string>).host).toBe("example.test")
  })

  test("res keeps status, status message and headers, and the header calls behave as node's", async () => {
    const answer = await fromNodeHandler((_req, res) => {
      res.statusCode = 202
      res.statusMessage = "Taken"
      res.setHeader("X-One", "1")
      res.setHeader("Set-Cookie", ["a=1", "b=2"])
      res.appendHeader("x-one", "2")
      expect(res.hasHeader("X-ONE")).toBe(true)
      expect(res.getHeader("x-one")).toEqual(["1", "2"])
      res.removeHeader("x-gone")
      expect(res.headersSent).toBe(false)
      res.end("body")
      expect(res.headersSent).toBe(true)
      expect(() => res.setHeader("x-late", "1")).toThrow("Cannot set headers after they are sent to the client")
    })(event("http://x/"))
    expect(answer?.status).toBe(202)
    expect(answer?.statusText).toBe("Taken")
    expect(answer?.headers.getSetCookie()).toEqual(["a=1", "b=2"])
    expect(answer?.headers.get("x-one")).toBe("1, 2")
  })

  test("writeHead accepts headers with or without a status message", async () => {
    for (const message of [undefined, "Ready"]) {
      const answer = await fromNodeHandler((_req, res) => {
        const headers = { "x-count": "object" }
        if (message === undefined) res.writeHead(200, headers)
        else res.writeHead(200, message, headers)
        res.end()
      })(event("http://x/"))
      expect(answer?.headers.get("x-count")).toBe("object")
      if (message) expect(answer?.statusText).toBe(message)
    }
  })

  test("writeHead keeps third-argument headers when the status message is undefined", async () => {
    for (const headers of [{ "Set-Cookie": ["a=1", "b=2"] }, ["Set-Cookie", "a=1", "Set-Cookie", "b=2"]]) {
      const answer = await fromNodeHandler((_req, res) => {
        res.writeHead(200, undefined, headers)
        res.end()
      })(event("http://x/"))
      expect(answer?.headers.getSetCookie()).toEqual(["a=1", "b=2"])
    }
  })

  test("writeHead replaces earlier values only for the names in its header list", async () => {
    const answer = await fromNodeHandler((_req, res) => {
      res.setHeader("Set-Cookie", "old=1")
      res.setHeader("X-Keep", "yes")
      res.writeHead(201, ["set-cookie", "a=1"])
      res.end()
    })(event("http://x/"))
    expect(answer?.headers.getSetCookie()).toEqual(["a=1"])
    expect(answer?.headers.get("x-keep")).toBe("yes")
  })

  test("writeHead keeps repeated headers in order, including separate cookies", async () => {
    const answer = await fromNodeHandler((_req, res) => {
      res.setHeader("Set-Cookie", "old=1")
      res.writeHead(201, ["Set-Cookie", "a=1", "X-Count", "one", "set-cookie", "b=2", "x-count", "two"])
      res.end()
    })(event("http://x/"))
    expect(answer?.headers.getSetCookie()).toEqual(["a=1", "b=2"])
    expect(answer?.headers.get("x-count")).toBe("one, two")
  })

  test("a header value with a line break is refused", async () => {
    await expect(
      fromNodeHandler((_req, res) => {
        res.setHeader("x-evil", "a\r\nset-cookie: b=1")
      })(event("http://x/")),
    ).rejects.toThrow('Invalid character in header content ["x-evil"]')
  })

  test("writeHead sets status and headers; the Response resolves at the first write and later writes stream in order", async () => {
    let finished = false
    const release = Promise.withResolvers<void>()
    const answer = await fromNodeHandler(async (_req, res) => {
      res.on("finish", () => (finished = true))
      res.writeHead(200, { "content-type": "text/plain" })
      res.write("one,")
      await release.promise
      res.write(new TextEncoder().encode("two,"))
      res.end("three")
    })(event("http://x/"))
    expect(answer?.headers.get("content-type")).toBe("text/plain")
    expect(finished).toBe(false)
    release.resolve()
    expect(await answer?.text()).toBe("one,two,three")
    // a Writable emits "finish" on the tick after _final, as Node's ServerResponse does
    await new Promise((resolve) => setImmediate(resolve))
    expect(finished).toBe(true)
  })

  test("a reader pulling one chunk per turn releases every buffered write", async () => {
    const answer = await fromNodeHandler((_req, res, next) => {
      res.write("one")
      res.end("two")
      next(new Error("late"))
    })(event("http://x/"))
    const reader = answer!.body!.getReader()
    const decoder = new TextDecoder()
    for (const chunk of ["one", "two"]) {
      expect(decoder.decode((await reader.read()).value)).toBe(chunk)
      await new Promise((resolve) => setImmediate(resolve))
    }
    expect((await reader.read()).done).toBe(true)
  })

  test("the body is streamed to req under the event's limit; a declared length above it is a 413 before the handler runs", async () => {
    const echo = fromNodeHandler(async (req, res) => {
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(chunk as Buffer)
      res.end(Buffer.concat(chunks).toString("utf8").toUpperCase())
    })
    const ok = await echo(event("http://x/", { method: "POST", body: "hello" }))
    expect(await ok?.text()).toBe("HELLO")
    let ran = false
    const refused = fromNodeHandler(() => void (ran = true))(
      event("http://x/", { method: "POST", body: "x", headers: { "content-length": String(2 * 1024 * 1024) } }),
    )
    await expect(refused).rejects.toMatchObject({ status: 413 })
    expect(ran).toBe(false)
  })

  test("an early answer releases the unread upload only after it is sent", async () => {
    const cancelled = Promise.withResolvers<unknown>()
    const body = new ReadableStream<Uint8Array>({ cancel: (reason) => cancelled.resolve(reason) })
    const upload = event("http://x/", { method: "POST", body, duplex: "half" } as RequestInit)
    const answer = await fromNodeHandler((_req, res) => res.end("early"))(upload)
    expect(await answer?.text()).toBe("early")
    expect(upload.request.bodyUsed).toBe(false)
    endRequest(upload)
    await expect(cancelled.promise).resolves.toBeUndefined()
  })

  test("a partially read upload also closes when the response ends", async () => {
    const cancelled = Promise.withResolvers<void>()
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => controller.enqueue(new Uint8Array([1])),
      cancel: () => cancelled.resolve(),
    })
    const upload = event("http://x/", { method: "POST", body, duplex: "half" } as RequestInit)
    const answer = await fromNodeHandler((req, res) => {
      req.once("data", () => res.end("enough"))
    })(upload)
    expect(await answer?.text()).toBe("enough")
    endRequest(upload)
    await cancelled.promise
  })

  test("a handler can still pipe the upload after flushing its response headers", async () => {
    const release = Promise.withResolvers<void>()
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(new TextEncoder().encode("one"))
        await release.promise
        controller.enqueue(new TextEncoder().encode("two"))
        controller.close()
      },
    })
    const upload = event("http://x/", { method: "POST", body, duplex: "half" } as RequestInit)
    const answer = await fromNodeHandler((req, res) => {
      res.flushHeaders()
      req.pipe(res)
    })(upload)
    const sent = afterSent(upload, upload.request, answer!, {})
    const reader = sent.body!.getReader()
    const decoder = new TextDecoder()
    expect(decoder.decode((await reader.read()).value)).toBe("one")
    await Bun.sleep(0)
    release.resolve()
    expect(decoder.decode((await reader.read()).value)).toBe("two")
    expect((await reader.read()).done).toBe(true)
  })

  test("next leaves an unread upload for the next handler", async () => {
    const upload = event("http://x/", { method: "POST", body: "untouched" })
    await fromNodeHandler((_req, _res, next) => next())(upload)
    endRequest(upload)
    expect(await upload.request.text()).toBe("untouched")
  })

  test("a disconnect after next still reaches earlier middleware in registration order", async () => {
    const client = new AbortController()
    const call = event("http://x/", { signal: client.signal })
    const seen: string[] = []
    let closed!: Promise<unknown>
    const first = fromNodeHandler((req, res, next) => {
      req.socket.on("close", () => seen.push("first"))
      closed = Promise.all([once(req, "close"), once(res, "close")])
      next()
    })
    await first(call)
    call.request.signal.addEventListener("abort", () => seen.push("between"))
    const pending = fromNodeHandler((req) => {
      req.socket.on("close", () => seen.push("second"))
    })(call)
    client.abort()
    await expect(pending).rejects.toBe(call.request.signal.reason)
    await closed
    expect(seen).toEqual(["first", "between", "second"])
  })

  test("middleware can assign its own req.signal", async () => {
    const call = event("http://x/")
    const original = call.request.signal
    const signal = AbortSignal.timeout(1000)
    await fromNodeHandler((req, _res, next) => {
      Object.assign(req, { signal })
      expect(req.signal).toBe(signal)
      next()
    })(call)
    expect(call.request.signal).toBe(original)
  })

  test("closing the middleware response releases its disconnect listener", async () => {
    const call = event("http://x/")
    const before = getEventListeners(call.request.signal, "abort")
    let closed!: Promise<unknown>
    const answer = await fromNodeHandler((_req, res) => {
      closed = once(res, "close")
      res.end("done")
    })(call)
    expect(await answer?.text()).toBe("done")
    await closed
    expect(getEventListeners(call.request.signal, "abort")).toEqual(before)
  })

  test("req.signal follows a disconnect even after the upload finishes", async () => {
    const client = new AbortController()
    const call = event("http://x/", { method: "POST", body: "hello", signal: client.signal })
    let signal!: AbortSignal
    await fromNodeHandler(async (req, _res, next) => {
      Object.setPrototypeOf(req, Object.create(IncomingMessage.prototype))
      signal = req.signal
      req.resume()
      await once(req, "end")
      next()
    })(call)
    expect(signal.aborted).toBe(false)
    client.abort()
    expect(signal.aborted).toBe(true)
  })

  test("next() resolves undefined and marks the event; next(error) rejects with it", async () => {
    const passed = event("http://x/")
    expect(await fromNodeHandler((_req, _res, next) => next())(passed)).toBeUndefined()
    expect(eventInternals(passed).passedOn).toBe(true)
    const boom = new Error("boom")
    await expect(fromNodeHandler((_req, _res, next) => next(boom))(event("http://x/"))).rejects.toBe(boom)
    await expect(fromNodeHandler(() => Promise.reject(boom))(event("http://x/"))).rejects.toBe(boom)
  })

  test("next(error) after a write fails the open response stream", async () => {
    let next!: NodeNext
    const answer = await fromNodeHandler((_req, res, forward) => {
      next = forward
      res.write("partial")
    })(event("http://x/"))
    const reader = answer!.body!.getReader()
    const boom = new Error("stream failed")
    try {
      expect(new TextDecoder().decode((await reader.read()).value)).toBe("partial")
      const pending = reader.read()
      next(boom)
      await expect(Promise.race([pending, Bun.sleep(0)])).rejects.toBe(boom)
    } finally {
      await reader.cancel().catch(() => {})
      reader.releaseLock()
    }
  })

  test("HEAD and 204 answers have no body, and a write after them is dropped", async () => {
    const head = await fromNodeHandler((_req, res) => {
      res.setHeader("content-length", "5")
      res.end("hello")
    })(event("http://x/", { method: "HEAD" }))
    expect([head?.body, head?.headers.get("content-length")]).toEqual([null, "5"])
    const none = await fromNodeHandler((_req, res) => {
      res.statusCode = 204
      res.end()
    })(event("http://x/"))
    expect([none?.status, none?.body]).toEqual([204, null])
  })

  test("the methods stay on the objects when Express swaps their prototypes", async () => {
    const answer = await fromNodeHandler((req, res) => {
      Object.setPrototypeOf(req, Object.create(IncomingMessage.prototype))
      Object.setPrototypeOf(res, Object.create(ServerResponse.prototype))
      res.statusCode = 201
      res.setHeader("x-express", "1")
      res.write("a")
      res.end(`${req.method} ${req.url} ${res.headersSent}`)
    })(event("http://x/swap?q=1"))
    expect([answer?.status, answer?.headers.get("x-express"), await answer?.text()]).toEqual([
      201,
      "1",
      "aGET /swap?q=1 true",
    ])
  })
})

const CONNECT = [
  `import { defineHandler, fromNodeHandler } from "hamur/server";`,
  `function connect() {`,
  `  const stack = [];`,
  `  const app = (req, res, done) => {`,
  `    const path = req.url.split("?")[0];`,
  `    let index = 0;`,
  `    const next = (error) => {`,
  `      const layer = stack[index++];`,
  `      if (!layer) return done(error);`,
  `      if (!path.startsWith(layer.prefix)) return next(error);`,
  `      layer.fn(req, res, next);`,
  `    };`,
  `    next();`,
  `  };`,
  `  app.use = (prefix, fn) => (stack.push({ prefix, fn }), app);`,
  `  return app;`,
  `}`,
  `const app = connect()`,
  `  .use("/legacy/json", (req, res) => {`,
  `    res.statusCode = 201;`,
  `    res.setHeader("content-type", "application/json");`,
  `    res.setHeader("x-legacy", "yes");`,
  `    res.end(JSON.stringify({ method: req.method, url: req.url, version: req.httpVersion, custom: req.headers["x-custom"], lower: Object.keys(req.headers).every((name) => name === name.toLowerCase()), remote: req.socket.remoteAddress }));`,
  `  })`,
  `  .use("/legacy/echo", async (req, res) => {`,
  `    const chunks = [];`,
  `    for await (const chunk of req) chunks.push(chunk);`,
  `    res.end(Buffer.concat(chunks).toString("utf8").toUpperCase());`,
  `  })`,
  `  .use("/legacy/stream", async (req, res) => {`,
  `    res.setHeader("content-type", "text/plain");`,
  `    for (const part of ["one", "two", "three"]) {`,
  `      res.write(part + "\\n");`,
  `      await new Promise((resolve) => setTimeout(resolve, 20));`,
  `    }`,
  `    res.end("done\\n");`,
  `  })`,
  `  .use("/legacy/boom", (req, res, next) => next(new Error("legacy failed")))`,
  `  .use("/legacy/missing", (req, res, next) => next());`,
  `export const legacy = defineHandler({ route: "/legacy/**:path", method: "*", raw: true, handler: (_, { event }) => fromNodeHandler((req, res, next) => app(req, res, next))(event) });`,
  "",
].join("\n")

const FILES = {
  "app/pages/index.ts": `export default () => "<h1>home</h1>";`,
  "app/pages/legacy/missing.ts": `export default () => "<h1>page missing</h1>";`,
  "server/index.ts": `export { legacy } from "./legacy.ts";\n`,
  "server/legacy.ts": CONNECT,
}

const DISCONNECT = {
  "middleware watch": `import { fromNodeHandler } from "hamur/server";
let closes = 0;
const left = Promise.withResolvers();
const watch = fromNodeHandler((req, res, next) => {
  req.socket.on("close", () => closes++);
  next();
});
export default async (event) => {
  if (event.url.pathname === "/noticed") {
    await left.promise;
    return { closes };
  }
  if (event.url.pathname !== "/later") return;
  await watch(event);
  event.request.signal.addEventListener("abort", () => left.resolve());
};`,
  "middleware later": `export default (event) => {
  if (event.url.pathname !== "/later") return;
  return new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("first"));
    }
  }));
};`,
}

async function created(preset: string): Promise<FakeApp> {
  const app = await createApp(
    preset === "bun" || preset === "node" ? { ...FILES, ...DISCONNECT } : FILES,
    `import { defineConfig } from ${DEFINE_CONFIG}\nexport default defineConfig(() => ({ framework: "fake", preset: ${JSON.stringify(preset)}, server: { maxBodySize: 1000 } }));`,
  )
  apps.push(app)
  return app
}

for (const runtime of ["bun", "node"] as const) {
  describe(`fromNodeHandler on ${runtime}`, () => {
    let served: ServedOutput

    beforeAll(async () => {
      const app = await created(runtime)
      await build(await createContext({ rootDir: app.root }))
      served = await serveOutput(app.root, runtime)
    }, BUILD_TIMEOUT)

    afterAll(() => served?.stop())

    const get = (path: string, init?: RequestInit) => fetch(`${served.origin}${path}`, init)

    test("a JSON route answers with status, headers and body, and req carries the request", async () => {
      const answer = await get("/legacy/json?a=1", { headers: { "X-Custom": "hi" } })
      expect([answer.status, answer.headers.get("content-type"), answer.headers.get("x-legacy")]).toEqual([
        201,
        "application/json",
        "yes",
      ])
      expect(await answer.json()).toMatchObject({
        method: "GET",
        url: "/legacy/json?a=1",
        version: "1.1",
        custom: "hi",
        lower: true,
        remote: expect.stringMatching(/127\.0\.0\.1|::1/),
      })
    })

    test("a posted body is read through req, and one over server.maxBodySize is a 413", async () => {
      const echoed = await get("/legacy/echo", { method: "POST", body: "hello" })
      expect(await echoed.text()).toBe("HELLO")
      expect((await get("/legacy/echo", { method: "POST", body: "x".repeat(5000) })).status).toBe(413)
    })

    test("streamed res.write chunks arrive in order, the first before the handler ends", async () => {
      const answer = await get("/legacy/stream")
      const reader = answer.body!.getReader()
      const decoder = new TextDecoder()
      const first = decoder.decode((await reader.read()).value)
      expect(first).toStartWith("one\n")
      expect(first).not.toContain("done")
      let all = first
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        all += decoder.decode(value)
      }
      expect(all).toBe("one\ntwo\nthree\ndone\n")
    })

    test("middleware hears the client leave during a later handler's response body", async () => {
      const client = new AbortController()
      const answer = await get("/later", { signal: client.signal })
      const reader = answer.body!.getReader()
      try {
        expect(new TextDecoder().decode((await reader.read()).value)).toBe("first")
        await Bun.sleep(40)
      } finally {
        client.abort()
        await reader.cancel().catch(() => {})
      }
      expect(await (await get("/noticed", { signal: AbortSignal.timeout(3000) })).json()).toEqual({ closes: 1 })
    })

    test("next() reaches the page, and next(error) is a 500", async () => {
      const page = await get("/legacy/missing", { headers: { accept: "text/html" } })
      expect([page.status, await page.text()]).toEqual([200, expect.stringContaining("<h1>page missing</h1>")])
      const none = await get("/legacy/unknown")
      expect(none.status).toBe(404)
      expect((await get("/legacy/boom")).status).toBe(500)
    })
  })
}

describe("a browser-target preset", () => {
  test(
    "the build fails naming the route",
    async () => {
      const app = await created("cloudflare")
      await expect(build(await createContext({ rootDir: app.root }))).rejects.toThrow(
        'fromNodeHandler in server/legacy.ts#legacy needs a node or bun preset; the "cloudflare" preset has no node:http',
      )
    },
    BUILD_TIMEOUT,
  )
})

describe("a node-target preset without a node entry", () => {
  test(
    "the aws-lambda server bundle carries the bridge",
    async () => {
      const app = await created("aws-lambda")
      await build(await createContext({ rootDir: app.root }))
      const dir = join(app.root, ".output/server")
      const files = (await readdir(dir, { recursive: true })).filter((file) => file.endsWith(".mjs"))
      const source = (await Promise.all(files.map((file) => readFile(join(dir, file), "utf8")))).join("\n")
      expect(source).toContain("Cannot set headers after they are sent to the client")
    },
    BUILD_TIMEOUT,
  )
})
