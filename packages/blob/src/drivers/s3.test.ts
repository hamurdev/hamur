import { afterAll, expect, test } from "bun:test"
import { diagnostic } from "hamur/server/internal"
import { fakeS3 } from "../../../../tests/utils/fake-s3.ts"
import { createBlobStore } from "../runtime/store.ts"
import { ensureBlob } from "../server/ensure.ts"
import type { ReadSecret, ResolvedBlobDriver } from "../types.ts"
import { openS3Driver } from "./s3.ts"
import { blobSuite } from "./suite.ts"

const s3 = fakeS3({ pageSize: 1000 })
afterAll(() => s3.stop())

let mount = 0
const plain: ReadSecret = (_, value) => value as string | undefined

const s3Store = (options: Partial<Extract<ResolvedBlobDriver, { driver: "s3" }>> = {}, secret = plain) => {
  const driver = openS3Driver(
    {
      driver: "s3",
      bucket: "test",
      endpoint: s3.endpoint,
      accessKeyId: "k",
      secretAccessKey: "s",
      base: `t${++mount}/`,
      ...options,
    },
    secret,
  )
  return createBlobStore(async () => driver)
}

blobSuite("s3", { make: async () => s3Store(), parts: () => s3.parts.splice(0) })

test("customMetadata is written as signed x-amz-meta-* headers and read back by head; the key is <base><pathname>", async () => {
  const blob = s3Store({ base: "meta/" })
  await blob.put("a/b.txt", "x", { customMetadata: { author: "ada" } })
  expect(s3.meta.get("meta/a/b.txt")).toMatchObject({
    contentType: "text/plain; charset=utf-8",
    metadata: { author: "ada" },
  })
  expect((await blob.head("a/b.txt"))!.customMetadata).toEqual({ author: "ada" })
})

test("a multipart upload that fails is aborted", async () => {
  const blob = s3Store()
  let sent = 0
  const failing = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent++ < 11) return controller.enqueue(new Uint8Array(1024 * 1024))
      controller.error(new Error("client went away"))
    },
  })
  await expect(blob.put("broken.bin", failing)).rejects.toThrow("client went away")
  expect(s3.uploads.size).toBe(0)
  expect(s3.seen.some((line) => /^DELETE .*broken\.bin\?uploadId=/.test(line))).toBe(true)
})

test("S3 errors carry the method, key, status and code; options read from runtimeConfig", async () => {
  s3.control.deny = true
  try {
    await expect(s3Store({ base: "err/" }).head("x")).rejects.toThrow("S3 HEAD s3://test/err/x failed: 403 Forbidden")
    await expect(s3Store({ base: "err/" }).get("x")).rejects.toThrow(
      "S3 GET s3://test/err/x failed: 403 AccessDenied: Access Denied",
    )
  } finally {
    s3.control.deny = false
  }
  const values: Record<string, string> = { BLOB_SECRET: "s" }
  const fromEnv: ReadSecret = (option, value) => {
    if (value === undefined || typeof value === "string") return value
    const read = values[value["~env"]]
    if (!read) throw new Error(`blob.${option} reads env "${value["~env"]}", which is not set`)
    return read
  }
  const blob = s3Store({ secretAccessKey: { "~env": "BLOB_SECRET" } }, fromEnv)
  expect((await blob.put("rc.txt", "ok")).size).toBe(2)
  await expect(s3Store({ secretAccessKey: { "~env": "NOPE" } }, fromEnv).head("x")).rejects.toThrow(
    'blob.secretAccessKey reads env "NOPE", which is not set',
  )
})

const deletesOf = async (run: () => Promise<void>) => {
  const from = s3.seen.length
  await run().catch(() => {})
  return s3.seen.slice(from)
}

test("delete sends several pathnames in DeleteObjects requests of 1000, and one pathname as a DELETE", async () => {
  const blob = s3Store({ base: "many/" })
  const names = Array.from({ length: 2001 }, (_, at) => `${at} & <é> "'\u{1f600}%2F+.txt`)
  for (const name of [...names, "kept"]) s3.objects.set(`many/${name}`, new Uint8Array(1))
  const seen = await deletesOf(() => blob.delete(names))
  expect(seen.map((line) => line.split("many/")[0])).toEqual([
    "POST /test?delete=",
    "POST /test?delete=",
    "DELETE /test/",
  ])
  expect([...s3.objects.keys()].filter((key) => key.startsWith("many/"))).toEqual(["many/kept"])
  expect(await deletesOf(() => blob.delete(["kept"]))).toEqual(["DELETE /test/many/kept"])
})

test("delete keeps a DELETE for a pathname XML cannot hold or would trim", async () => {
  const blob = s3Store({ base: "" })
  const odd = ["a\u0001b", "a\rb", "a\nb", "a\uffffb", " a", "a "]
  for (const name of [...odd, "a", "b"]) s3.objects.set(name, new Uint8Array(1))
  const seen = await deletesOf(() => blob.delete([...odd, "b", "none"]))
  expect(seen.map((line) => line.split(" ")[0])).toEqual(["POST", ...odd.map(() => "DELETE")])
  expect([...odd, "a", "b"].filter((name) => s3.objects.delete(name))).toEqual(["a"])
})

test("a key DeleteObjects could not delete is thrown with its code after the others are deleted", async () => {
  const blob = s3Store({ base: "lock/" })
  const names = Array.from({ length: 1500 }, (_, at) => `${at}`)
  for (const name of names) s3.objects.set(`lock/${name}`, new Uint8Array(1))
  s3.control.locked.add("lock/7")
  try {
    await expect(blob.delete(names)).rejects.toMatchObject({
      message: "S3 DELETE s3://test/lock/7 failed: 200 AccessDenied: Access Denied",
      code: "AccessDenied",
    })
    expect([...s3.objects.keys()].filter((key) => key.startsWith("lock/"))).toEqual(["lock/7"])
  } finally {
    s3.control.locked.clear()
  }
})

const xmlError = (status: number, code: string) => () =>
  new Response(`<?xml version="1.0"?><Error><Code>${code}</Code><Message>no</Message></Error>`, { status })

for (const [name, answer] of [
  ["501 NotImplemented", xmlError(501, "NotImplemented")],
  ["405 MethodNotAllowed", xmlError(405, "MethodNotAllowed")],
  ["400 InvalidRequest", xmlError(400, "InvalidRequest")],
  ["200 with an error", xmlError(200, "MalformedXML")],
  ["200 with nothing", () => new Response("")],
] as const)
  test(`a service that answers DeleteObjects ${name} gets single DELETEs, and is asked once`, async () => {
    const blob = s3Store({ base: "single/" })
    const names = Array.from({ length: 1200 }, (_, at) => `${at}`)
    for (const key of names) s3.objects.set(`single/${key}`, new Uint8Array(1))
    s3.control.deleteObjects = answer
    try {
      const seen = await deletesOf(() => blob.delete(names))
      expect(seen.filter((line) => line.startsWith("POST"))).toHaveLength(1)
      expect(seen.filter((line) => line.startsWith("DELETE"))).toHaveLength(1200)
      expect([...s3.objects.keys()].filter((key) => key.startsWith("single/"))).toEqual([])
      expect((await deletesOf(() => blob.delete(["a", "b"]))).sort()).toEqual([
        "DELETE /test/single/a",
        "DELETE /test/single/b",
      ])
    } finally {
      s3.control.deleteObjects = undefined
    }
  })

test("a passing failure of DeleteObjects does not end its use", async () => {
  const blob = s3Store({ base: "again/" })
  const both = () => blob.delete(["a", "b"])
  try {
    s3.control.deleteObjects = xmlError(503, "SlowDown")
    await expect(both()).rejects.toMatchObject({ code: "SlowDown", status: 503 })
    s3.control.deleteObjects = xmlError(400, "RequestTimeout")
    expect((await deletesOf(both)).sort()).toEqual([
      "DELETE /test/again/a",
      "DELETE /test/again/b",
      "POST /test?delete=",
    ])
    s3.control.deleteObjects = undefined
    s3.control.deny = true
    const from = s3.seen.length
    await expect(both()).rejects.toThrow("S3 DELETE s3://test/again/")
    // The first refused DELETE rejects the call while the other one may still be on its way.
    while (s3.seen.length < from + 3) await Bun.sleep(1)
  } finally {
    s3.control.deleteObjects = undefined
    s3.control.deny = false
  }
  expect(await deletesOf(both)).toEqual(["POST /test?delete="])
})

test("presign PUT: the URL stores the object with its signed type under <base><pathname>, and head sees it", async () => {
  const blob = s3Store({ base: "pre/" })
  const url = await blob.presign("/up/a b.png", { method: "PUT", contentType: "image/png" })
  expect(new URL(url).searchParams.get("X-Amz-Expires")).toBe("3600")
  expect(new URL(url).searchParams.get("X-Amz-SignedHeaders")).toBe("content-type;host")
  expect((await fetch(url, { method: "PUT", body: "png!", headers: { "content-type": "image/png" } })).status).toBe(200)
  expect(s3.objects.has("pre/up/a b.png")).toBe(true)
  expect(await blob.head("up/a b.png")).toMatchObject({ pathname: "up/a b.png", contentType: "image/png", size: 4 })
  expect((await fetch(url, { method: "PUT", body: "<p>", headers: { "content-type": "text/html" } })).status).toBe(403)
  expect(await (await blob.get("up/a b.png"))!.text()).toBe("png!")
})

test("presign GET reads the object; past expiresIn on the fake's clock the URL is refused", async () => {
  const blob = s3Store()
  await blob.put("doc.txt", "hello")
  const url = await blob.presign("doc.txt", { method: "GET", expiresIn: 60 })
  expect(await (await fetch(url)).text()).toBe("hello")
  const now = s3.control.now
  s3.control.now = () => Date.now() + 61_000
  try {
    const response = await fetch(url)
    expect(response.status).toBe(403)
    expect(await response.text()).toContain("<Code>AccessDenied</Code><Message>Request has expired</Message>")
  } finally {
    s3.control.now = now
  }
})

test("presign checks expiresIn, the method, the pathname and the type before signing", async () => {
  const blob = s3Store()
  for (const expiresIn of [0, 604801, 1.5]) {
    await expect(blob.presign("a", { method: "GET", expiresIn })).rejects.toThrow(
      diagnostic("HAMUR_E2235", `presign expiresIn must be 1 to 604800 seconds (got ${expiresIn})`),
    )
  }
  expect(await blob.presign("a", { method: "GET", expiresIn: 604800 })).toContain("X-Amz-Expires=604800&")
  await expect(blob.presign("a", { method: "DELETE" as "GET" })).rejects.toThrow(
    diagnostic({ code: "HAMUR_E5207", message: 'presign method must be "GET" or "PUT" (got "DELETE")' }, {}),
  )
  await expect(blob.presign("a/../b", { method: "GET" })).rejects.toThrow(
    new TypeError('Invalid blob pathname "a/../b"'),
  )
  await expect(blob.presign("a", { method: "PUT", contentType: "image/png, text/html" })).rejects.toThrow(
    "HAMUR_E5219 Invalid blob content type",
  )
  await expect(blob.presign("a", { method: "GET", contentType: "text/plain" })).rejects.toThrow(
    diagnostic(
      { code: "HAMUR_E5221", message: "presign contentType is signed on a PUT only: a GET sends no body" },
      {},
    ),
  )
  await expect(blob.presign("a", { method: "GET", contentLength: 5 })).rejects.toThrow(
    diagnostic(
      { code: "HAMUR_E5221", message: "presign contentLength is signed on a PUT only: a GET sends no body" },
      {},
    ),
  )
  await expect(blob.presign("a", { method: "PUT", contentType: "text/plain;charset=utf-8" })).rejects.toThrow(
    diagnostic(
      {
        code: "HAMUR_E5222",
        message:
          'Invalid presign content type "text/plain;charset=utf-8": pass "text/plain; charset=utf-8", the form that is signed',
      },
      {},
    ),
  )
  await expect(blob.presign("a", { method: "PUT", contentType: "Image/PNG" })).rejects.toThrow('pass "image/png"')
})

test("presign PUT without contentType signs the type put would store: the extension's, else application/octet-stream", async () => {
  const blob = s3Store()
  const png = await blob.presign("b.png", { method: "PUT" })
  const sent = await fetch(png, {
    method: "PUT",
    body: "<script>",
    headers: { "content-type": "image/png, text/html" },
  })
  expect(sent.status).toBe(403)
  expect(await sent.text()).toContain("<Code>SignatureDoesNotMatch</Code>")
  expect(await blob.head("b.png")).toBeUndefined()
  expect((await fetch(png, { method: "PUT", body: "png", headers: { "content-type": "image/png" } })).status).toBe(200)
  expect((await blob.head("b.png"))!.contentType).toBe("image/png")
  const raw = await blob.presign("raw", { method: "PUT" })
  expect(
    (await fetch(raw, { method: "PUT", body: "x", headers: { "content-type": "application/octet-stream" } })).status,
  ).toBe(200)
  expect((await blob.head("raw"))!.contentType).toBe("application/octet-stream")
})

test("the documented check of a presigned upload: presign PUT, upload, head, ensureBlob, delete when it fails", async () => {
  const blob = s3Store()
  const url = await blob.presign("avatars/big.png", { method: "PUT", contentType: "image/png" })
  expect(
    (await fetch(url, { method: "PUT", body: new Uint8Array(2048), headers: { "content-type": "image/png" } })).status,
  ).toBe(200)
  const stored = (await blob.head("avatars/big.png"))!
  expect(() => ensureBlob(stored, { maxSize: "4KB", types: ["image"] })).not.toThrow()
  expect(() => ensureBlob(stored, { types: ["application/pdf"] })).toThrow(
    "File type image/png is not allowed (allowed: application/pdf)",
  )
  let refused: unknown
  try {
    ensureBlob(stored, { maxSize: "1KB", types: ["image"] })
  } catch (error) {
    refused = error
    await blob.delete(stored.pathname)
  }
  expect(refused).toMatchObject({ status: 400, message: "File size 2.0KB is over 1KB" })
  expect(await blob.head("avatars/big.png")).toBeUndefined()
})

test("an s3 driver without a bucket or keys throws when it first runs", async () => {
  const driver = openS3Driver({ driver: "s3", endpoint: s3.endpoint, base: "" } as never, plain)
  await expect(driver.head("x")).rejects.toThrow(
    diagnostic(
      {
        code: "HAMUR_E5208",
        message: "The s3 blob driver needs blob.bucket (or S3_BUCKET / AWS_BUCKET in the environment)",
      },
      {},
    ),
  )
})

for (const failure of ["create", "part", "complete"]) {
  test("a streamed put releases the reader after failure at " + failure, async () => {
    let aborts = 0
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const url = new URL(request.url)
        await request.arrayBuffer()
        if (request.method === "DELETE") {
          aborts++
          return new Response(null, { status: 400 })
        }
        const step = url.searchParams.has("uploads") ? "create" : request.method === "PUT" ? "part" : "complete"
        if (step === failure) return new Response("<Error><Code>Refused</Code></Error>", { status: 400 })
        return new Response("<UploadId>id</UploadId>", { headers: { etag: "e" } })
      },
    })
    const store = s3Store({ endpoint: server.url.origin })

    try {
      const stream = new Blob([new Uint8Array(10 * 1024 * 1024)]).stream()
      await expect(store.put("failed", stream)).rejects.toThrow("Refused")
      expect(aborts).toBe(failure === "create" ? 0 : 1)
      expect(stream.locked).toBe(false)
    } finally {
      await server.stop(true)
    }
  })
}
