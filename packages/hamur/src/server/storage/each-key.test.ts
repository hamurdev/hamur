import { afterAll, afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test"
import {
  FAKE_AZURE_ACCOUNT,
  FAKE_AZURE_CONTAINER,
  FAKE_AZURE_KEY,
  fakeAzureBlob,
} from "../../../../../tests/utils/fake-azure-blob.ts"
import { fakeNetlifyBlobs } from "../../../../../tests/utils/fake-netlify-blobs.ts"
import { fakeS3 } from "../../../../../tests/utils/fake-s3.ts"
import { FAKE_BLOB_TOKEN, fakeVercelBlob } from "../../../../../tests/utils/fake-vercel-blob.ts"
import { azureBlobDriver } from "./drivers/azure-blob.ts"
import { cloudflareR2Driver, type R2Bucket } from "./drivers/cloudflare-r2.ts"
import { netlifyBlobsDriver } from "./drivers/netlify-blobs.ts"
import { s3Driver } from "./drivers/s3.ts"
import { vercelBlobDriver } from "./drivers/vercel-blob.ts"
import { HEADER_MAX, wrap } from "./envelope.ts"
import type { StorageDriver } from "./index.ts"

interface Item {
  method: string
  key: string
  ranged: boolean
}

let items: Item[] = []
let running = 0
let peak = 0
let before: (item: Item) => Response | void = () => {}

async function observed<T extends Response | null>(item: Item, send: () => Promise<T>): Promise<T> {
  items.push(item)
  peak = Math.max(peak, ++running)
  try {
    await Bun.sleep(2)
    return (before(item) as T | undefined) ?? (await send())
  } finally {
    running--
  }
}

const realFetch = globalThis.fetch
const observedFetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const request = input instanceof Request ? input : undefined
  const key = /k\d\d$/.exec(new URL(request?.url ?? String(input)).pathname)?.[0]
  if (!key) return realFetch(input, init)
  const headers = new Headers(init?.headers ?? request?.headers)
  const range = headers.get("range") ?? headers.get("x-ms-range")
  const method = init?.method ?? request?.method ?? "GET"
  return observed({ method, key, ranged: range === `bytes=0-${HEADER_MAX - 1}` }, () => realFetch(input, init))
}) as typeof fetch

const s3 = fakeS3()
const azure = fakeAzureBlob()
const vercel = fakeVercelBlob()
const netlify = fakeNetlifyBlobs()
afterAll(() => {
  s3.stop()
  azure.stop()
  vercel.stop()
  netlify.stop()
})

const bucketObjects = new Map<string, Uint8Array>()
const bucket: R2Bucket = {
  get: (key, options) =>
    observed({ method: "GET", key, ranged: options?.range.length === HEADER_MAX }, async () => {
      const object = bucketObjects.get(key)
      if (!object) return null
      if (options && !object.length) throw new Error("get: Unspecified error (0)")
      return new Response(object.slice(0, options?.range.length) as Uint8Array<ArrayBuffer>)
    }),
  put: async () => {},
  delete: async (keys) => void [keys].flat().forEach((key) => bucketObjects.delete(key)),
  list: async () => ({ objects: [...bucketObjects.keys()].map((key) => ({ key })), truncated: false }),
}

interface Store {
  driver: StorageDriver
  put(key: string, bytes: Uint8Array): void
  drop(key: string): void
  empty(): void
  ranged: boolean
  clearsOneByOne: boolean
  readsAtOnce: number
}

const stores: Record<string, Store> = {
  s3: {
    driver: s3Driver({
      bucket: "test",
      endpoint: s3.endpoint,
      accessKeyId: "k",
      secretAccessKey: "s",
      region: "us-east-1",
    }),
    put: (key, bytes) => {
      s3.objects.set(key, bytes)
      s3.meta.set(key, { contentType: "", metadata: {}, etag: '"e"', lastModified: new Date() })
    },
    drop: (key) => void s3.objects.delete(key),
    empty: () => s3.objects.clear(),
    ranged: true,
    clearsOneByOne: true,
    readsAtOnce: 16,
  },
  "azure-blob": {
    driver: azureBlobDriver({
      accountName: FAKE_AZURE_ACCOUNT,
      containerName: FAKE_AZURE_CONTAINER,
      accountKey: FAKE_AZURE_KEY,
      endpoint: azure.endpoint,
    }),
    put: (key, bytes) => void azure.blobs.set(key, { bytes, modified: new Date(), etag: '"e"' }),
    drop: (key) => void azure.blobs.delete(key),
    empty: () => azure.blobs.clear(),
    ranged: true,
    clearsOneByOne: true,
    readsAtOnce: 16,
  },
  "vercel-blob": {
    driver: vercelBlobDriver({}, { token: FAKE_BLOB_TOKEN, api: vercel.api, content: vercel.content }),
    put: (key, bytes) =>
      void vercel.blobs.set(key, {
        bytes,
        access: "private",
        modified: new Date(),
        url: `${vercel.content("teststore")}/${key}`,
      }),
    drop: (key) => void vercel.blobs.delete(key),
    empty: () => vercel.blobs.clear(),
    ranged: true,
    clearsOneByOne: false,
    readsAtOnce: 1,
  },
  "netlify-blobs": {
    driver: netlifyBlobsDriver({ name: "lists" }, { context: () => netlify.context() }),
    put: (key, bytes) => {
      const store = netlify.stores.get("site:lists") ?? new Map<string, Uint8Array>()
      netlify.stores.set("site:lists", store.set(key, bytes))
    },
    drop: (key) => void netlify.stores.get("site:lists")!.delete(key),
    empty: () => netlify.stores.clear(),
    ranged: false,
    clearsOneByOne: true,
    readsAtOnce: 16,
  },
  "cloudflare-r2": {
    driver: cloudflareR2Driver({ binding: "BUCKET" }, async () => ({ BUCKET: bucket })),
    put: (key, bytes) => void bucketObjects.set(key, bytes),
    drop: (key) => void bucketObjects.delete(key),
    empty: () => bucketObjects.clear(),
    ranged: true,
    clearsOneByOne: false,
    readsAtOnce: 16,
  },
}

const keys = Array.from({ length: 40 }, (_, at) => `k${String(at).padStart(2, "0")}`)
const value = new Uint8Array(5000).fill(65)

for (const [name, store] of Object.entries(stores)) {
  describe(`${name}: a listing asks for each item`, () => {
    const { driver } = store
    let fetchSpy: { mockRestore(): void }
    beforeEach(() => {
      fetchSpy = spyOn(globalThis, "fetch").mockImplementation(observedFetch)
      for (const key of keys) store.put(key, wrap(value))
      items = []
      peak = 0
      before = () => {}
    })
    afterEach(() => {
      fetchSpy.mockRestore()
      store.empty()
    })

    test("getKeys reads each item once, several at a time where the store allows it, and gives the live keys in order", async () => {
      store.put("k07", wrap(value, Date.now() - 1000))
      store.put("k08", wrap(value, Date.now() + 60_000))
      expect(await driver.getKeys("")).toEqual(keys.filter((key) => key !== "k07"))
      expect(items.map(({ key }) => key).sort()).toEqual(keys)
      expect(items.every(({ ranged }) => ranged === store.ranged)).toBe(true)
      expect(peak).toBe(store.readsAtOnce)
    })

    test("hasItem reads one item, and an expired or missing one is absent", async () => {
      store.put("k07", wrap(value, Date.now() - 1000))
      expect(await driver.hasItem("k01")).toBe(true)
      expect(items).toEqual([{ method: "GET", key: "k01", ranged: store.ranged }])
      expect(await driver.hasItem("k07")).toBe(false)
      expect(await driver.hasItem("k99")).toBe(false)
    })

    test("clear leaves nothing behind", async () => {
      await driver.clear("")
      expect(peak).toBe(store.clearsOneByOne ? 16 : 0)
      expect(items.length).toBe(store.clearsOneByOne ? keys.length : 0)
      expect(await driver.getKeys("")).toEqual([])
    })

    test("on Workers at most six requests are in flight", async () => {
      const agent = spyOn(navigator, "userAgent", "get").mockReturnValue("Cloudflare-Workers")
      try {
        expect(await driver.getKeys("")).toEqual(keys)
        expect(peak).toBe(Math.min(6, store.readsAtOnce))
        await driver.clear("")
        expect(peak).toBe(Math.min(6, store.readsAtOnce))
      } finally {
        agent.mockRestore()
      }
    })

    test("an item deleted between the listing and its read is left out", async () => {
      before = ({ key }) => {
        if (key === "k20") store.drop(key)
      }
      expect(await driver.getKeys("")).toEqual(keys.filter((key) => key !== "k20"))
    })

    test("an object without the expiry header fails the listing and hasItem", async () => {
      for (const foreign of ["x".repeat(100), ""]) {
        store.put("k20", new TextEncoder().encode(foreign))
        await expect(driver.getKeys("")).rejects.toThrow("HAMUR_E2195")
        await expect(driver.hasItem("k20")).rejects.toThrow("HAMUR_E2195")
      }
    })

    test("a request that fails ends the listing with its error and starts no further one", async () => {
      before = ({ key }) => {
        if (key !== "k05") return
        if (name === "cloudflare-r2") throw new Error("k05 failed: 403")
        return new Response(null, { status: 403 })
      }
      await expect(driver.getKeys("")).rejects.toThrow(/k05 failed: 403/)
      expect(new Set(items.map(({ key }) => key)).size).toBeLessThan(keys.length)
      if (!store.clearsOneByOne) return
      items = []
      await expect(driver.clear("")).rejects.toThrow(/k05 failed: 403/)
      expect(new Set(items.map(({ key }) => key)).size).toBeLessThan(keys.length)
    })
  })
}
