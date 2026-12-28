import { diagnostic } from "../shared/diagnostic-link.ts"
import { AsyncLocalStorage } from "node:async_hooks"
import { expect, test } from "bun:test"
import { readAsset } from "./assets.ts"
import { sharedRequestContext, withEvent, type RequestStore } from "./context.ts"
import { createEvent } from "./event.ts"

test("readAsset decodes a data: URI, base64 or percent-encoded", async () => {
  const base64 = await readAsset("data:image/svg+xml;base64,PHN2Zy8+")
  expect(base64.headers.get("content-type")).toBe("image/svg+xml")
  expect(await base64.text()).toBe("<svg/>")
  const text = await readAsset("data:,a%20b")
  expect(text.headers.get("content-type")).toBe("text/plain;charset=US-ASCII")
  expect(await text.text()).toBe("a b")
})

test("readAsset takes a path or a data: URI, and a path outside a request needs the request's event", async () => {
  await expect(readAsset("https://example.com/a.png")).rejects.toThrow(
    diagnostic("HAMUR_E2424", 'readAsset(url): "https://example.com/a.png" is not an asset URL'),
  )
  await expect(readAsset("/_hamur/a.png")).rejects.toThrow(
    diagnostic("HAMUR_E2427", "useEvent() was called outside a request"),
  )
})

test("readAsset on vercel and netlify needs the address of the deployment", async () => {
  sharedRequestContext(() => new AsyncLocalStorage<RequestStore>())
  const saved = { VERCEL_URL: process.env.VERCEL_URL, DEPLOY_URL: process.env.DEPLOY_URL }
  delete process.env.VERCEL_URL
  delete process.env.DEPLOY_URL
  try {
    const on = (name: string) =>
      withEvent(createEvent(new Request("http://localhost/x"), { runtime: { name } }), () => readAsset("/a.png"))
    await expect(on("vercel")).rejects.toThrow(
      diagnostic("HAMUR_E2425", "readAsset needs VERCEL_URL, which Vercel sets for every deployment"),
    )
    await expect(on("netlify")).rejects.toThrow(
      diagnostic("HAMUR_E2425", "readAsset needs DEPLOY_URL, which Netlify sets for every deployment"),
    )
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
})

const paths = [
  ["/logo.svg?x=1#top", "/logo.svg?x=1"],
  ["/a/../logo", "/logo"],
  ["/a//b?x=//host", "/a//b?x=//host"],
  ["/%2Fhost/%5Cfile", "/%2Fhost/%5Cfile"],
  ["/a/..//host/x", "//host/x"],
  ["/.//host/x?q=1", "//host/x?q=1"],
  ["/a/%2e%2E//host/x", "//host/x"],
  ["/\\host/x", "//host/x"],
  ["/a/..\\\\host/x", "//host/x"],
  ["/.//user@host/x", "//user@host/x"],
  ["/.//host:8080/x", "//host:8080/x"],
] as const

test.each(["vercel", "netlify", "netlify-edge", "custom", "cloudflare"])(
  "readAsset keeps the address selected for %s",
  async (name) => {
    sharedRequestContext(() => new AsyncLocalStorage<RequestStore>())
    const saved = { VERCEL_URL: process.env.VERCEL_URL, DEPLOY_URL: process.env.DEPLOY_URL }
    const real = globalThis.fetch
    const netlify = Object.getOwnPropertyDescriptor(globalThis, "Netlify")
    const send = async (input: Request | URL | string, init?: RequestInit) => {
      const request = new Request(input, init)
      expect(request.redirect).toBe("follow")
      return new Response(request.url)
    }
    try {
      process.env.VERCEL_URL = "app.vercel.test"
      process.env.DEPLOY_URL = "https://app.netlify.test"
      Object.defineProperty(globalThis, "Netlify", {
        configurable: true,
        value: { env: { get: (key: string) => (key === "DEPLOY_URL" ? "https://edge.netlify.test" : undefined) } },
      })
      globalThis.fetch = send as typeof fetch
      const env = name === "cloudflare" ? { ASSETS: { fetch: send } } : undefined
      const event = createEvent(new Request("https://incoming.test/"), { runtime: { name, env } })
      const origin =
        new Map([
          ["vercel", "https://app.vercel.test"],
          ["netlify", "https://app.netlify.test"],
          ["netlify-edge", "https://edge.netlify.test"],
        ]).get(name) ?? "https://incoming.test"
      const answers = await withEvent(event, () =>
        Promise.all(paths.map(async ([path]) => (await readAsset(path)).text())),
      )
      expect(answers).toEqual(paths.map(([, path]) => origin + path))
    } finally {
      globalThis.fetch = real
      if (netlify) Object.defineProperty(globalThis, "Netlify", netlify)
      else Reflect.deleteProperty(globalThis, "Netlify")
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    }
  },
)
