import { afterAll, expect, spyOn, test } from "bun:test"
import * as promises from "node:fs/promises"
import { open, type FileHandle, chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, relative } from "node:path"
import { createBlobStore } from "../runtime/store.ts"
import { openFsDriver } from "./fs.ts"
import { blobSuite } from "./suite.ts"

const dirs: string[] = []
afterAll(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })))
})

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "hamur-blob-"))
  dirs.push(dir)
  return dir
}

const fsStore = (base: string) => {
  const driver = openFsDriver({ driver: "fs", base }, () => undefined)
  return createBlobStore(async () => driver)
}

blobSuite("fs", { make: async () => fsStore(await tempDir()) })

test("fs keeps metadata at meta/<pathname>.json naming its object file objects/<pathname>.<id>.data; a put replaces both", async () => {
  const base = await tempDir()
  const blob = fsStore(base)
  const stored = await blob.put("a b/..x.txt", "hi", { customMetadata: { k: "v" } })
  const meta = JSON.parse(await readFile(join(base, "meta", "a%20b", "%2E%2Ex%2Etxt.json"), "utf8"))
  expect(meta).toEqual({
    id: expect.stringMatching(/^[0-9a-f]{32}$/),
    contentType: "text/plain; charset=utf-8",
    size: 2,
    etag: stored.etag,
    uploadedAt: stored.uploadedAt.toISOString(),
    customMetadata: { k: "v" },
  })
  expect(await readdir(join(base, "objects", "a%20b"))).toEqual([`%2E%2Ex%2Etxt.${meta.id}.data`])
  expect(stored.etag).toBe('"2-8f434346648f6b96"')
  await blob.put("a b/..x.txt", "again")
  expect(await readdir(join(base, "objects", "a%20b"))).toHaveLength(1)
  expect(await readdir(join(base, "tmp"))).toEqual([])
  await blob.delete("a b/..x.txt")
  expect([await readdir(join(base, "objects", "a%20b")), await readdir(join(base, "meta", "a%20b"))]).toEqual([[], []])
})

test("get retries when a replacement removes the selected object before it opens", async () => {
  const base = await tempDir()
  const blob = fsStore(base)
  await blob.put("item", "before")
  const prototype = Object.getPrototypeOf(Bun.file(join(base, "item"))) as Bun.BunFile
  const exists = spyOn(prototype, "exists").mockImplementationOnce(async () => {
    await blob.put("item", "after")
    return false
  })
  try {
    expect(await (await blob.get("item"))?.text()).toBe("after")
  } finally {
    exists.mockRestore()
  }
})

test("a published replacement succeeds and the next put retries old object cleanup", async () => {
  const base = await tempDir()
  const blob = fsStore(base)
  await blob.put("item", "before")
  const [name] = await readdir(join(base, "objects"))
  const old = join(base, "objects", name!)
  await rm(old)
  await mkdir(old)
  const stored = await blob.put("item", "after")
  expect((await blob.head("item"))?.etag).toBe(stored.etag)
  expect(await (await blob.get("item"))?.text()).toBe("after")
  await rm(old, { recursive: true })
  await Bun.write(old, "before")
  await blob.put("other", "next")
  expect(await Bun.file(old).exists()).toBe(false)
})

test("delete retires metadata even if the next put must retry byte cleanup", async () => {
  const base = await tempDir()
  const blob = fsStore(base)
  await blob.put("a.txt", "hi")
  const [name] = await readdir(join(base, "objects"))
  const object = join(base, "objects", name!)
  await rm(object)
  await mkdir(join(object, "held"), { recursive: true })
  await blob.delete("a.txt")
  expect(await blob.head("a.txt")).toBeUndefined()
  expect((await blob.list()).blobs).toEqual([])
  await blob.delete("a.txt")
  await rm(object, { recursive: true })
  await Bun.write(object, "hi")
  await blob.put("other", "next")
  expect(await Bun.file(object).exists()).toBe(false)
})

for (const operation of ["delete", "replace"])
  test(`a new file driver retries the retired version after ${operation}`, async () => {
    const base = await tempDir()
    const blob = fsStore(base)
    await blob.put("item", "old")
    const [name] = await readdir(join(base, "objects"))
    const old = join(base, "objects", name!)
    await rm(old)
    await mkdir(old)
    if (operation === "delete") await blob.delete("item")
    else await blob.put("item", "new")
    await rm(old, { recursive: true })
    await Bun.write(old, "old")
    const writing = join(base, "objects", "writing.data")
    await Bun.write(writing, "pending")
    const next = fsStore(base)
    await next.list()
    expect(await Bun.file(old).exists()).toBe(false)
    expect(await Bun.file(writing).text()).toBe("pending")
    expect(await (await next.get("item"))?.text()).toBe(operation === "delete" ? undefined : "new")
  })

test("a failed metadata rename removes both staged files and keeps the previous object", async () => {
  const base = await tempDir()
  const blob = fsStore(base)
  await blob.put("held", "before")
  const previous = await readdir(join(base, "objects"))
  const meta = join(base, "meta", "held.json")
  const contents = await readFile(meta)
  await rm(meta)
  await mkdir(meta)
  await expect(blob.put("held", "after")).rejects.toThrow()
  expect(await readdir(join(base, "objects"))).toEqual(previous)
  expect(await readdir(join(base, "tmp"))).toEqual([])
  await rm(meta, { recursive: true })
  await Bun.write(meta, contents)
  expect(await (await blob.get("held"))?.text()).toBe("before")
})

test("racing puts to one pathname leave exactly the object file the metadata names", async () => {
  const base = await tempDir()
  const blob = fsStore(base)
  await Promise.all(Array.from({ length: 12 }, (_, at) => blob.put("race.txt", String(at).repeat(at + 1))))
  const { id } = JSON.parse(await readFile(join(base, "meta", "race%2Etxt.json"), "utf8"))
  expect(await readdir(join(base, "objects"))).toEqual([`race%2Etxt.${id}.data`])
  expect(await readdir(join(base, "tmp"))).toEqual([])
})

test("a stream fs is serving keeps the version it opened while a put replaces the pathname", async () => {
  const blob = fsStore(await tempDir())
  const first = "a".repeat(300 * 1024)
  await blob.put("long.txt", first)
  const response = await blob.serve({ request: new Request("http://x/") } as never, "long.txt")
  await blob.put("long.txt", "b".repeat(10))
  expect(await response.text()).toBe(first)
  expect(await (await blob.get("long.txt"))!.text()).toBe("b".repeat(10))
})

test("a segment too long for a file name is the pathname error, not ENAMETOOLONG", async () => {
  const blob = fsStore(await tempDir())
  const long = "ü".repeat(40)
  await expect(blob.put(`a/${long}`, "x")).rejects.toThrow(
    new TypeError(`Invalid blob pathname ${JSON.stringify(`a/${long}`)}`),
  )
  await expect(blob.put("x".repeat(201), "x")).rejects.toThrow("Invalid blob pathname")
  expect((await blob.put("x".repeat(200), "x")).size).toBe(1)
})

test("fs get is lazy: the Blob reads the file when it is read", async () => {
  const blob = fsStore(await tempDir())
  await blob.put("lazy.txt", "first")
  const got = await blob.get("lazy.txt")
  expect(got!.size).toBe(5)
  expect(await got!.text()).toBe("first")
})

test("an invalid cursor is a TypeError", async () => {
  const blob = fsStore(await tempDir())
  await expect(blob.list({ cursor: "%%%" })).rejects.toThrow('Invalid blob list cursor "%%%"')
})

test("presign is not available on fs", async () => {
  await expect(fsStore(await tempDir()).presign("a.txt", { method: "GET" })).rejects.toThrow(
    new Error("presign is not available on the fs driver; use serve(event, pathname), or the s3 driver"),
  )
})

test.skipIf(process.getuid?.() === 0 || process.platform === "win32")(
  "failed metadata removal leaves the published bytes readable",
  async () => {
    const base = await tempDir()
    const blob = fsStore(base)
    const stored = await blob.put("held", "before")
    const dir = join(base, "meta")
    await chmod(dir, 0o555)
    try {
      await expect(blob.delete("held")).rejects.toThrow()
    } finally {
      await chmod(dir, 0o755)
    }
    expect(await blob.head("held")).toEqual(stored)
    expect((await blob.list()).blobs).toHaveLength(1)
    expect(await (await blob.serve({ request: new Request("http://x/") } as never, "held")).text()).toBe("before")
  },
)

test("delete and replacement leave open readers alone", async () => {
  const blob = fsStore(await tempDir())
  const before = "a".repeat(300 * 1024)
  await blob.put("item", before)
  const response = await blob.serve({ request: new Request("http://x/") } as never, "item")
  await Promise.all([blob.delete("item"), blob.put("item", "after")])
  expect(await response.text()).toBe(before)
  expect(await (await blob.get("item"))?.text()).toBe("after")
})

test("a cursor keeps every character of the pathname", async () => {
  const blob = fsStore(await tempDir())
  const names = ["a", "ü/b", "\uFEFFa", "\uFEFFb/c", "\uFEFFd"]
  for (const name of names) await blob.put(name, "x")
  let cursor: string | undefined
  for (const name of names) {
    const page = await blob.list({ limit: 1, ...(cursor ? { cursor } : {}) })
    expect(page.blobs.map((item) => item.pathname)).toEqual([name])
    cursor = page.cursor
  }
  expect(cursor).toBeUndefined()
})

/** Runs `work` and returns the metadata folders it read, each with the number of names it held. */
async function foldersRead(base: string, work: () => Promise<unknown>): Promise<Record<string, number>> {
  const meta = join(base, "meta")
  const original = promises.readdir as (...args: unknown[]) => Promise<string[]>
  const read: Record<string, number> = {}
  const spy = spyOn(promises, "readdir").mockImplementation((async (...args: unknown[]) => {
    const names = await original(...args)
    const path = String(args[0])
    if (path.startsWith(meta)) read[relative(meta, path)] = names.length
    return names
  }) as never)
  try {
    await work()
  } finally {
    spy.mockRestore()
  }
  return read
}

test("list reads only the folders that the prefix, the cursor and the limit need", async () => {
  const base = await tempDir()
  const blob = fsStore(base)
  for (let user = 10; user < 40; user++)
    for (const name of ["a", "b", "c/d"]) await blob.put(`users/${user}/${name}`, "x")
  const ignoresCase = await stat(join(base, "META")).then(
    () => true,
    () => false,
  )
  // Where the disk ignores case, the folders above the prefix are read for how they are spelled.
  const above: Record<string, number> = ignoresCase ? { "": 1, users: 30 } : {}
  const inUser = { ...above, "users/20": 3, "users/20/c": 1 }
  expect(await foldersRead(base, () => blob.list({ prefix: "users/20/" }))).toEqual(inUser)
  expect(await foldersRead(base, () => blob.list({ prefix: "users/20/a" }))).toEqual({ ...above, "users/20": 3 })
  expect(await foldersRead(base, () => blob.list({ prefix: "users/20/", folded: true }))).toEqual(inUser)
  expect(await foldersRead(base, () => blob.list({ prefix: "none/" }))).toEqual(ignoresCase ? { "": 1 } : {})
  const first = await foldersRead(base, () => blob.list({ limit: 2 }))
  expect(first).toEqual({ "": 1, users: 30, "users/10": 3, "users/11": 3, "users/10/c": 1 })
  let cursor: string | undefined
  for (let page = 0; page < 10; page++) cursor = (await blob.list({ limit: 6, ...(cursor ? { cursor } : {}) })).cursor
  const deep = await foldersRead(base, () => blob.list({ limit: 2, cursor: cursor! }))
  expect(Object.keys(deep).filter((folder) => /^users\/[12]/.test(folder))).toEqual(["users/29", "users/29/c"])
  expect(Object.keys(deep).length).toBeLessThan(10)
})

test("list pages are those of the sorted pathnames, whatever sorts between a folder and a file of its name", async () => {
  const blob = fsStore(await tempDir())
  const names = [
    "a",
    "a/b",
    "a/b/c",
    "a/b-c",
    "a-b",
    "a!/x",
    "a.b/c",
    "a.b",
    "a0",
    "Z/b",
    "é/a",
    "%/a b",
    "\u{1d4b3}/x",
    "\uffee",
  ]
  for (const name of [...names, "a/b/gone/1", "gone/2", "gone/deep/3"]) await blob.put(name, "x")
  await blob.delete(["a/b/gone/1", "gone/2", "gone/deep/3"])
  names.sort()
  for (const folded of [false, true])
    for (const prefix of ["", "a", "a/", "a/b", "a/b/", "a.b/", "\u{1d4b3}/", "b", "a0/"])
      for (const limit of [1, 2, 3, 1000]) {
        const expected = new Set(
          names
            .filter((name) => name.startsWith(prefix))
            .map((name) => {
              const slash = folded ? name.indexOf("/", prefix.length) : -1
              return slash === -1 ? name : name.slice(0, slash + 1)
            }),
        )
        const seen: string[] = []
        let cursor: string | undefined
        do {
          const page = await blob.list({ prefix, limit, folded, ...(cursor ? { cursor } : {}) })
          const items = [...page.blobs.map((item) => item.pathname), ...(page.folders ?? [])].sort()
          expect(items.length).toBeLessThanOrEqual(limit)
          expect(page.hasMore).toBe(page.cursor !== undefined)
          seen.push(...items)
          cursor = page.cursor
        } while (cursor)
        expect(seen).toEqual([...expected])
      }
})

test("list goes on when a folder is removed while it is read, and skips files the store did not write", async () => {
  const base = await tempDir()
  const blob = fsStore(base)
  for (const name of ["a/1", "b/1", "c/1"]) await blob.put(name, "x")
  for (const name of [".DS_Store", "%.json", ".json", "%2F.json"]) await Bun.write(join(base, "meta", "a", name), "")
  const original = promises.readdir as (...args: unknown[]) => Promise<string[]>
  const spy = spyOn(promises, "readdir").mockImplementation((async (...args: unknown[]) => {
    const names = await original(...args)
    if (args[0] === join(base, "meta")) await rm(join(base, "meta", "b"), { recursive: true })
    return names
  }) as never)
  try {
    expect((await blob.list()).blobs.map((item) => item.pathname)).toEqual(["a/1", "c/1"])
  } finally {
    spy.mockRestore()
  }
  expect((await blob.list({ folded: true })).folders).toEqual(["a/", "c/"])
})

test.skipIf(process.platform === "win32")(
  "list follows a folder that is a link (skipped on Windows: creating symlinks may require elevated privileges)",
  async () => {
    const base = await tempDir()
    const other = await tempDir()
    const blob = fsStore(base)
    await fsStore(other).put("x/1", "x")
    await blob.put("a", "x")
    await symlink(join(other, "meta", "x"), join(base, "meta", "linked"))
    expect((await blob.list()).blobs.map((item) => item.pathname)).toEqual(["a", "linked/1"])
    expect((await blob.list({ prefix: "linked/" })).blobs.map((item) => item.pathname)).toEqual(["linked/1"])
    expect((await blob.list({ folded: true })).folders).toEqual(["linked/"])
  },
)

test("a prefix matches the case of the pathname, also where the disk ignores it", async () => {
  const base = await tempDir()
  const blob = fsStore(base)
  await blob.put("Users/Ada/1", "x")
  const listed = async (prefix: string) => (await blob.list({ prefix })).blobs.map((item) => item.pathname)
  for (const ignoresCase of [false, true]) {
    if (ignoresCase) await mkdir(join(base, "META"), { recursive: true })
    expect(await listed("Users/Ada/")).toEqual(["Users/Ada/1"])
    expect(await listed("users/Ada/")).toEqual([])
    expect(await listed("Users/ada/")).toEqual([])
  }
})

for (const mode of ["serve", "join", "cancel", "eof", "mismatch"]) {
  test("fs closes the source handle once on " + mode, async () => {
    const base = await tempDir()
    const driver = openFsDriver({ driver: "fs", base }, () => undefined)
    const write = { contentType: "text/plain", customMetadata: {} }
    const bytes = new Uint8Array([42])
    const object = await driver.put("item", bytes, write)
    const id = await driver.multipart.create("out", write)
    await driver.multipart.uploadPart("out", id, 1, bytes)
    const probe = await open(join(base, "probe"), "w")
    const prototype = Object.getPrototypeOf(probe) as FileHandle
    await probe.close()
    const original = prototype.close
    const closed: FileHandle[] = []
    const close = spyOn(prototype, "close").mockImplementation(function (this: FileHandle) {
      closed.push(this)
      return original.call(this)
    })
    const read = spyOn(prototype, "read")
    let source: FileHandle | undefined
    const started = Promise.withResolvers<void>()
    const resume = Promise.withResolvers<void>()
    if (mode !== "eof" && mode !== "mismatch")
      read.mockImplementationOnce(async function (this: FileHandle) {
        source = this
        if (mode === "cancel") {
          started.resolve()
          await resume.promise
          return { bytesRead: 1, buffer: bytes }
        }
        throw new Error("read failed")
      })
    try {
      if (mode === "join" || mode === "mismatch") {
        await expect(driver.multipart.complete("out", id, [{ partNumber: 1, etag: "wrong" }])).rejects.toThrow(
          mode === "join" ? "read failed" : "Invalid upload request",
        )
        expect(closed).toHaveLength(2)
      } else {
        const stream = await driver.open("item", object.etag)
        if (!stream || stream === "changed") throw new Error("missing stream")
        if (mode === "cancel") {
          await started.promise
          const cancelled = stream.cancel()
          resume.resolve()
          await cancelled
        } else if (mode === "serve") await expect(new Response(stream).arrayBuffer()).rejects.toThrow("read failed")
        else expect(await new Response(stream).bytes()).toEqual(bytes)
        expect(closed).toHaveLength(1)
      }
      if (source) expect(closed.filter((handle) => handle === source)).toHaveLength(1)
    } finally {
      read.mockRestore()
      close.mockRestore()
      if (source && !closed.includes(source)) await source.close()
    }
  })
}
