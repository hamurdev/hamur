import { expect, test } from "bun:test"
import type { IncomingMessage } from "node:http"
import { Readable } from "node:stream"
import edgeone from "./edgeone.ts"
import { finish, platformCalls } from "./lambda-shared.ts"
import stormkit from "./stormkit.ts"

test("settle drains work registered during a wait before flushing", async () => {
  const log: string[] = []
  const first = Promise.withResolvers<void>()
  const call = platformCalls(
    {
      async fetch(_, platform) {
        platform!.waitUntil!(
          first.promise.then(() => {
            platform!.waitUntil!(Bun.sleep(0).then(() => log.push("nested")))
          }),
        )
        return new Response()
      },
      async flush() {
        log.push("flush")
      },
    },
    new Request("https://example.org"),
    undefined,
  )
  await call.response
  const done = call.settle()
  first.resolve()
  await done
  expect(log).toEqual(["nested", "flush"])
})

test("a failed answer still flushes and keeps its error if flushing fails", async () => {
  const failure = new Error("answer")
  let flushed = false
  const { handler } = stormkit({
    async fetch() {
      throw failure
    },
    async flush() {
      flushed = true
      throw new Error("flush")
    },
  })
  await expect(handler({})).rejects.toBe(failure)
  expect(flushed).toBe(true)
})

test("a failed body read drains work started during conversion and keeps its error", async () => {
  const events: string[] = []
  const failure = new Error("body")
  const { handler } = stormkit({
    async fetch(_, platform) {
      return new Response(
        new ReadableStream(
          {
            pull() {
              events.push("read")
              platform!.waitUntil!(Bun.sleep(0).then(() => events.push("work")))
              throw failure
            },
          },
          { highWaterMark: 0 },
        ),
      )
    },
    async flush() {
      events.push("flush")
      throw new Error("flush")
    },
  })
  await expect(handler({}, {}, () => events.push("callback"))).rejects.toBe(failure)
  expect(events).toEqual(["read", "work", "flush"])
})

function incoming() {
  return Object.assign(Readable.from([Buffer.from("ab")]), {
    method: "POST",
    headers: {},
    rawHeaders: [],
    socket: {},
  }) as unknown as IncomingMessage
}

test("EdgeOne accepts the exact byte limit and keeps a handler rejection before overflow", async () => {
  const failure = new Error("handler")
  const events: string[] = []
  const { handler } = edgeone(
    {
      async fetch(request) {
        request.signal.addEventListener("abort", () => events.push("abort"))
        if (request.headers.has("fail")) throw failure
        return new Response(await request.text())
      },
      async flush() {
        events.push("flush")
      },
    },
    { maxRequestBodySize: 2 },
  )
  const exact = await handler(incoming())
  expect(exact.status).toBe(200)
  expect(await exact.text()).toBe("ab")
  const req = incoming()
  req.rawHeaders.push("fail", "yes")
  await expect(handler(req)).rejects.toBe(failure)
  expect(events).toEqual(["flush", "flush"])
})

test("EdgeOne checks declared length even for a request without a body", async () => {
  const { handler } = edgeone(
    {
      async fetch() {
        throw new Error("unexpected handler")
      },
    },
    { maxRequestBodySize: 1 },
  )
  const req = incoming()
  req.method = "HEAD"
  req.headers["content-length"] = "2"
  const response = await handler(req)
  expect(response.status).toBe(413)
  expect(response.headers.get("connection")).toBe("close")
})

test("EdgeOne sends the size error before work finishes and flushes before the stream ends", async () => {
  const work = Promise.withResolvers<void>()
  let flushed = false
  const events: string[] = []
  const { handler } = edgeone(
    {
      async fetch(request, platform) {
        request.signal.addEventListener("abort", () => events.push("abort"))
        platform!.waitUntil!(work.promise.then(() => events.push("work")))
        return new Response(await request.text())
      },
      async flush() {
        events.push("flush")
        flushed = true
      },
    },
    { maxRequestBodySize: 1 },
  )
  const response = await handler(incoming())
  expect(response.status).toBe(413)
  expect(events).toEqual(["abort"])
  expect(response.headers.get("connection")).toBe("close")
  const reader = response.body!.getReader()
  expect(new TextDecoder().decode((await reader.read()).value)).toBe("Payload Too Large")
  expect(flushed).toBe(false)
  work.resolve()
  expect((await reader.read()).done).toBe(true)
  expect(flushed).toBe(true)
  expect(events).toEqual(["abort", "work", "flush"])
})

test("EdgeOne cancels a late stream once without reading it or delaying the 413", async () => {
  const late = Promise.withResolvers<Response>()
  const events: string[] = []
  const { handler } = edgeone(
    {
      async fetch(request) {
        await request.text().catch(() => {})
        return late.promise
      },
      async flush() {
        events.push("flush")
      },
    },
    { maxRequestBodySize: 1 },
  )
  const response = await handler(incoming())
  expect(response.status).toBe(413)
  expect(await response.text()).toBe("Payload Too Large")
  expect(events).toEqual(["flush"])

  const body = new ReadableStream<Uint8Array>(
    {
      pull() {
        events.push("pull")
      },
      cancel() {
        events.push("cancel")
        throw new Error("cancel")
      },
    },
    { highWaterMark: 0 },
  )
  late.resolve(new Response(body))
  await Bun.sleep(0)
  expect(events).toEqual(["flush", "cancel"])
})

test("EdgeOne flushes even when cancelling the response rejects", async () => {
  let flushed = false
  const failure = new Error("cancel")
  const { handler } = edgeone({
    async fetch() {
      return new Response(
        new ReadableStream<Uint8Array>({
          cancel() {
            throw failure
          },
        }),
      )
    },
    async flush() {
      flushed = true
    },
  })
  const response = await handler(incoming())
  await expect(response.body!.cancel()).rejects.toBe(failure)
  expect(flushed).toBe(true)
})

test("a synchronous host failure still drains once, even if flushing fails", async () => {
  const failure = new Error("host")
  let calls = 0
  const { response, settle } = platformCalls(
    {
      fetch() {
        throw failure
      },
      async flush() {
        calls++
        throw new Error("flush")
      },
    },
    new Request("https://example.org"),
    undefined,
  )
  await expect(finish(response, settle)).rejects.toBe(failure)
  await expect(settle()).rejects.toThrow("flush")
  expect(calls).toBe(1)
})
test("a successful answer exposes a flush failure once", async () => {
  const failure = new Error("flush")
  let calls = 0
  await expect(
    finish(Promise.resolve("ok"), async () => {
      calls++
      throw failure
    }),
  ).rejects.toBe(failure)
  expect(calls).toBe(1)
})
