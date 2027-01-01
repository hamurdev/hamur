import { expect, spyOn, test } from "bun:test"
import { setRequestScopedFlights } from "../../../hamur/src/server/in-flight.ts"
import type { OgImageRuntime } from "../build/templates.ts"
import { defineOgTemplate, escapeHtml } from "../template.ts"
import { pageOf, encodeParams, imageFile, imageVersion, signedText } from "../url.ts"
import { answerImage, type OgRouteContext } from "./route.ts"
import { signature } from "./sign.ts"

const SECRET = "a-fixed-test-secret-of-32-chars!"
const CONFIG: OgImageRuntime = {
  template: "Default",
  width: 1200,
  height: 630,
  prerender: true,
  runtime: true,
  runtimeExt: "png",
  baseURL: "/",
  fonts: [],
  emoji: "noto",
  names: ["Default", "Post"],
  components: [],
  versions: { Default: "11111111", Post: "22222222" },
  files: {},
}

let rendered = 0
const post = defineOgTemplate((props: { title?: string }, { site }) => {
  rendered++
  return `<h1>${escapeHtml(props.title)}</h1><p>${escapeHtml(site.name)}</p>`
})

const context = (overrides: Partial<OgRouteContext> = {}, signed = true): OgRouteContext => ({
  config: CONFIG,
  dev: false,
  ...(signed ? { secret: SECRET } : {}),
  template: async (name) => (name === "Post" ? (post as never) : undefined),
  site: { name: "Acme" },
  ...overrides,
})

async function signedUrl(
  props: Record<string, unknown>,
  ext: "png" | "svg" | "html" = "png",
  page = "blog/a",
): Promise<string> {
  const v = imageVersion({ page, template: "Post", version: "22222222", props, width: 1200, height: 630 })
  const p = encodeParams(["Post", props, 1200, 630])
  const s = await signature(signedText(page, v, ext, p), SECRET)
  return `https://example.com/_hamur/og/${imageFile(page, v, ext)}?p=${p}&s=${s}`
}

const answer = async (url: string, over?: Partial<OgRouteContext>, signed = true) => {
  const response = await answerImage(new Request(url), context(over, signed))
  return { status: response.status, type: response.headers.get("content-type"), body: await response.text() }
}

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])

test("a signed .png URL answers the rasteriser's PNG, immutable, after the template ran for the page", async () => {
  const jobs: unknown[] = []
  const response = await answerImage(
    new Request(await signedUrl({ title: "A" })),
    context({ rasterise: async (job) => (jobs.push(job), PNG_BYTES) }),
  )
  expect(response.status).toBe(200)
  expect(response.headers.get("content-type")).toBe("image/png")
  expect(response.headers.get("cache-control")).toBe("public, max-age=31536000, immutable")
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(PNG_BYTES)
  expect(jobs).toEqual([
    { html: "<h1>A</h1><p>Acme</p>", width: 1200, height: 630, baseURL: "/", page: "/blog/a", template: "Post" },
  ])
})

test("a .png URL with no rasteriser, one that has no browser now, or one that answers no PNG, answers the template as SVG for no-store; a .svg URL is SVG for good", async () => {
  let asked = 0
  const cases = [
    ["png", {}, "no-store"],
    ["png", { rasterise: async () => void asked++ }, "no-store"],
    ["png", { rasterise: async () => (asked++, new TextEncoder().encode("<html>quota</html>")) }, "no-store"],
    ["svg", { rasterise: async () => (asked++, PNG_BYTES) }, "public, max-age=31536000, immutable"],
  ] as const
  for (const [ext, over, cacheControl] of cases) {
    const response = await answerImage(new Request(await signedUrl({ title: "A" }, ext)), context(over))
    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toBe("image/svg+xml")
    expect(response.headers.get("cache-control")).toBe(cacheControl)
    expect(response.headers.get("content-security-policy")).toContain("default-src 'none'")
    const svg = await response.text()
    expect(svg).toStartWith(
      '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630"><foreignObject',
    )
    expect(svg).toContain("<h1>A</h1><p>Acme</p>")
  }
  expect(asked).toBe(2)
})

test("an image is stored in the cache under og:<s> and the next request is answered from it without the template", async () => {
  const stored = new Map<string, Uint8Array>()
  const cache = {
    get: async (key: string) => stored.get(key),
    set: async (key: string, bytes: Uint8Array) => void stored.set(key, bytes),
  }
  const url = await signedUrl({ title: "A" })
  await answerImage(new Request(url), context({ cache, rasterise: async () => PNG_BYTES }))
  expect([...stored.keys()]).toEqual([`og:${new URL(url).searchParams.get("s")}`])
  const before = rendered
  const again = await answerImage(new Request(url), context({ cache, rasterise: async () => undefined }))
  expect(again.headers.get("content-type")).toBe("image/png")
  expect(rendered).toBe(before)
})

test("an SVG answered in place of a PNG, or bytes that are no PNG, are not cached, so a browser found later still renders the PNG", async () => {
  const stored = new Map<string, Uint8Array>()
  const cache = {
    get: async (key: string) => stored.get(key),
    set: async (key: string, bytes: Uint8Array) => void stored.set(key, bytes),
  }
  await answerImage(new Request(await signedUrl({ title: "A" })), context({ cache, rasterise: async () => undefined }))
  await answerImage(
    new Request(await signedUrl({ title: "A" })),
    context({ cache, rasterise: async () => new TextEncoder().encode("not a png") }),
  )
  expect(stored.size).toBe(0)
})

test("a template that throws fails the request naming the page and the template", async () => {
  const throwing = async () => () => {
    throw new Error("boom")
  }
  await expect(
    answerImage(new Request(await signedUrl({ title: "A" })), context({ template: throwing })),
  ).rejects.toThrow('og-image: /blog/a: template "Post" threw: boom')
})

test("a tampered, missing or malformed signature answers 403 og-image: bad signature before the template runs", async () => {
  const url = new URL(await signedUrl({ title: "A" }))
  const s = url.searchParams.get("s")!
  const variants = [
    (u: URL) => u.searchParams.set("s", `${s.slice(0, -1)}${s.endsWith("0") ? "1" : "0"}`),
    (u: URL) => u.searchParams.delete("s"),
    (u: URL) => u.searchParams.set("s", s.toUpperCase()),
    (u: URL) => u.searchParams.set("p", encodeParams(["Post", { title: "B" }, 1200, 630])),
    (u: URL) => (u.pathname = u.pathname.replace("blog/a", "blog/b")),
    (u: URL) => (u.pathname = u.pathname.replace(".png", ".svg")),
  ]
  const before = rendered
  for (const change of variants) {
    const target = new URL(url)
    change(target)
    expect(await answer(target.href)).toEqual({
      status: 403,
      type: "text/plain; charset=utf-8",
      body: "og-image: bad signature",
    })
  }
  expect(rendered).toBe(before)
})

test("a signed URL whose version does not match its props answers 404", async () => {
  const p = encodeParams(["Post", { title: "A" }, 1200, 630])
  const s = await signature(signedText("blog/a", "00000000", "png", p), SECRET)
  expect((await answer(`https://example.com/_hamur/og/blog/a.00000000.png?p=${p}&s=${s}`)).status).toBe(404)
})

test("without ogImage.runtime outside hamur dev the route answers 404 to any URL", async () => {
  expect((await answer(await signedUrl({ title: "A" }), {}, false)).status).toBe(404)
})

test("the preview .html is answered in hamur dev only, with the props escaped in the wrapper document", async () => {
  const props = { title: "<script>alert(1)</script>" }
  const v = imageVersion({ page: "blog/a", template: "Post", version: "22222222", props, width: 1200, height: 630 })
  const url = `http://localhost:3000/_hamur/og/blog/a.${v}.html?p=${encodeParams(["Post", props, 1200, 630])}`
  const dev = await answerImage(new Request(url), context({ dev: true }, false))
  expect(dev.status).toBe(200)
  expect(dev.headers.get("content-type")).toBe("text/html; charset=utf-8")
  expect(dev.headers.get("content-security-policy")).toContain("default-src 'none'")
  const html = await dev.text()
  expect(html).toContain("<h1>&lt;script&gt;alert(1)&lt;/script&gt;</h1><p>Acme</p>")
  expect(html).not.toContain("<script>")
  expect(html).toContain('<base href="http://localhost:3000/">')
  expect(html).toContain("html,body{margin:0;width:1200px;height:630px;overflow:hidden}")
  expect((await answer(await signedUrl(props, "html"))).status).toBe(404)
})

test("an unknown template or a page that is no image file answers 404", async () => {
  const p = encodeParams(["Nope", {}, 1200, 630])
  const dev = { dev: true }
  expect(
    (
      await answer(
        `http://localhost/_hamur/og/blog/a.${imageVersion({ page: "blog/a", template: "Nope", version: "x", props: {}, width: 1200, height: 630 })}.html?p=${p}`,
        dev,
        false,
      )
    ).status,
  ).toBe(404)
  expect((await answer("http://localhost/_hamur/og/blog/a.html?p=", dev, false)).status).toBe(404)
  expect((await answer("http://localhost/_hamur/other", dev, false)).status).toBe(404)
})

test("a URL over the size bound answers 414 before anything is decoded", async () => {
  const { status } = await answer(
    `https://example.com/_hamur/og/a.00000000.png?p=${"x".repeat(17_000)}&s=${"0".repeat(64)}`,
  )
  expect(status).toBe(414)
})

test("HEAD gets the status and no body", async () => {
  const response = await answerImage(
    new Request(await signedUrl({ title: "A" }), { method: "HEAD" }),
    context({ rasterise: async () => PNG_BYTES }),
  )
  expect(response.status).toBe(200)
  expect(response.headers.get("content-type")).toBe("image/png")
  expect(await response.text()).toBe("")
})

test("the fonts of the build are written in front of the template's HTML, and a template with no emoji gets no emoji face", async () => {
  const jobs: string[] = []
  const fonts = {
    css: '@font-face{font-family:"Inter"}',
    families: ["Inter"],
    emoji: [{ range: "U+1F600-1F64F", src: "url(data:font/woff2;base64,AA==)" }],
  }
  const response = await answerImage(
    new Request(await signedUrl({ title: "A" }, "html")),
    context({ fonts, dev: true }, false),
  )
  const body = await response.text()
  expect(body).toContain('<style>@font-face{font-family:"Inter"}</style><h1>A</h1>')
  expect(body).not.toContain("Noto Color Emoji")
  await answerImage(
    new Request(await signedUrl({ title: "A" })),
    context({ fonts, rasterise: async (job) => (jobs.push(job.html), PNG_BYTES) }),
  )
  expect(jobs[0]).toStartWith("<style>@font-face")
})

test("a template that writes an emoji gets the emoji faces that cover it, under Noto Color Emoji and each font family", async () => {
  const fonts = {
    css: "",
    families: ["Inter"],
    emoji: [
      { range: "U+1F600-1F64F", src: "url(data:font/woff2;base64,AA==)" },
      { range: "U+2600-26FF", src: "url(data:font/woff2;base64,BB==)" },
    ],
  }
  const response = await answerImage(
    new Request(await signedUrl({ title: "Hi 😀" }, "html")),
    context({ fonts, dev: true }, false),
  )
  const body = await response.text()
  expect(body).toContain(
    '@font-face{font-family:"Noto Color Emoji";src:url(data:font/woff2;base64,AA==);unicode-range:U+1F600-1F64F;font-display:block}',
  )
  expect(body).toContain('@font-face{font-family:"Inter";src:url(data:font/woff2;base64,AA==)')
  expect(body).not.toContain("BB==")
})

test("the image cache keeps separate entries for root and the index page", async () => {
  const pages: string[] = []
  const stored = new Map<string, Uint8Array>()
  const ctx = context({
    rasterise: async (job) => {
      pages.push(job.page)
      return PNG_BYTES
    },
    cache: {
      get: async (key) => stored.get(key),
      set: async (key, bytes) => {
        stored.set(key, bytes)
      },
    },
  })
  for (const path of ["/", "/index", "/index/", "/"]) {
    const response = await answerImage(new Request(await signedUrl({ title: "A" }, "png", pageOf(path))), ctx)
    expect(response.status).toBe(200)
  }
  expect(pages).toEqual(["/", "/index"])
  expect(stored.size).toBe(2)
})

/** A rasteriser that holds every render until `finish`, and a cache that counts. */
function held(overrides: Partial<OgRouteContext> = {}) {
  const gate = Promise.withResolvers<Uint8Array | undefined>()
  const stored = new Map<string, Uint8Array>()
  const calls = { render: 0, set: 0 }
  const shared = context({
    rasterise: () => (calls.render++, gate.promise),
    cache: {
      get: async (key) => stored.get(key),
      set: async (key, bytes) => {
        calls.set++
        stored.set(key, bytes)
      },
    },
    ...overrides,
  })
  const ask = (url: string, method = "GET") => answerImage(new Request(url, { method }), shared)
  return { ask, calls, finish: gate.resolve, fail: gate.reject }
}

const arrived = () => Bun.sleep(20)

test("requests for one image while it renders share the render and the cache write, GET and HEAD alike", async () => {
  const url = await signedUrl({ title: "A" })
  const { ask, calls, finish } = held()
  const first = ask(url)
  await arrived()
  const waiting = Promise.all([first, ask(url), ask(url, "HEAD")])
  await arrived()
  finish(PNG_BYTES)
  const answers = await waiting
  expect(calls).toEqual({ render: 1, set: 1 })
  expect(answers.map((response) => response.headers.get("content-type"))).toEqual(Array(3).fill("image/png"))
  expect(await Promise.all(answers.map(async (response) => (await response.arrayBuffer()).byteLength))).toEqual([
    PNG_BYTES.length,
    PNG_BYTES.length,
    0,
  ])
})

test("a render that fails rejects every waiting request and is not remembered", async () => {
  const url = await signedUrl({ title: "A" })
  let renders = 0
  const { ask } = held({
    rasterise: async () => {
      await arrived()
      if (++renders === 1) throw new Error("tab crashed")
      return PNG_BYTES
    },
  })
  const answers = await Promise.allSettled([ask(url), ask(url), ask(url)])
  expect(answers.map((answer) => answer.status === "rejected" && answer.reason.message)).toEqual(
    Array(3).fill("tab crashed"),
  )
  expect(renders).toBe(1)
  expect((await ask(url)).status).toBe(200)
  expect(renders).toBe(2)
})

test("a finished render is not kept: without a cache, or after an SVG in place of the PNG, the next request renders again", async () => {
  const url = await signedUrl({ title: "A" })
  let renders = 0
  const { ask } = held({ cache: undefined, rasterise: async () => (renders++, await arrived(), undefined) })
  const answers = await Promise.all([ask(url), ask(url)])
  expect(answers.map((response) => response.headers.get("cache-control"))).toEqual(["no-store", "no-store"])
  expect(renders).toBe(1)
  await ask(url)
  expect(renders).toBe(2)
})

test("another image, another origin and hamur dev each render on their own", async () => {
  const url = await signedUrl({ title: "A" })
  const other = await signedUrl({ title: "B" })
  for (const [urls, over, renders] of [
    [[url, url], {}, 1],
    [[url, other], {}, 2],
    [[url, url.replace("example.com", "other.example")], {}, 2],
    [[url, url], { dev: true }, 2],
  ] as const) {
    const { ask, calls, finish } = held(over)
    const waiting = Promise.all(urls.map((each) => ask(each)))
    await arrived()
    finish(PNG_BYTES)
    await waiting
    expect(calls.render).toBe(renders)
  }
})

test("a request whose signature does not fit its props is refused while that signature's image renders", async () => {
  const url = await signedUrl({ title: "A" })
  const { ask, finish } = held()
  const first = ask(url)
  await arrived()
  const forged = new URL(url)
  forged.searchParams.set("p", encodeParams(["Post", { title: "B" }, 1200, 630]))
  const refused = await ask(forged.href)
  finish(PNG_BYTES)
  expect(refused.status).toBe(403)
  expect((await first).status).toBe(200)
})

test("on Workers, where a request cannot await another request's promise, each request renders", async () => {
  setRequestScopedFlights(true)
  try {
    const url = await signedUrl({ title: "A" })
    const { ask, calls, finish } = held()
    const waiting = Promise.all([ask(url), ask(url)])
    await arrived()
    finish(PNG_BYTES)
    await waiting
    expect(calls.render).toBe(2)
  } finally {
    setRequestScopedFlights(false)
  }
})

test("a render that has run for the rasteriser's bound is joined no more: the next request renders anew, and later ones join that", async () => {
  const url = await signedUrl({ title: "hung" })
  let templates = 0
  const hung = Promise.withResolvers<string>()
  const fresh = Promise.withResolvers<string>()
  const { ask, finish } = held({
    template: async () => () => (++templates === 1 ? hung.promise : fresh.promise),
  })
  let now = 1000
  const clock = spyOn(performance, "now").mockImplementation(() => now)
  try {
    const first = ask(url)
    await arrived()
    now += 9_999
    const joined = ask(url)
    await arrived()
    expect(templates).toBe(1)
    now += 1
    const second = ask(url)
    await arrived()
    const third = ask(url)
    await arrived()
    expect(templates).toBe(2)
    finish(PNG_BYTES)
    fresh.resolve("<b>ok</b>")
    expect((await Promise.all([second, third])).map((response) => response.status)).toEqual([200, 200])
    hung.resolve("<b>late</b>")
    expect((await Promise.all([first, joined])).map((response) => response.status)).toEqual([200, 200])
  } finally {
    clock.mockRestore()
  }
})

test("a failed cache write fails the request that rendered and no other, and is not remembered", async () => {
  const url = await signedUrl({ title: "A" })
  let writes = 0
  let renders = 0
  const { ask } = held({
    rasterise: async () => (renders++, await arrived(), PNG_BYTES),
    cache: {
      get: async () => undefined,
      set: async () => {
        if (++writes === 1) throw new Error("store dropped")
      },
    },
  })
  const answers = await Promise.allSettled([ask(url), ask(url), ask(url)])
  // Each request checks its signature first, so any of the three may be the one that renders.
  const seen = answers.map((answer) => (answer.status === "fulfilled" ? answer.value.status : answer.reason.message))
  expect(seen.sort()).toEqual([200, 200, "store dropped"])
  expect(renders).toBe(1)
  expect((await ask(url)).status).toBe(200)
  expect(renders).toBe(2)
})
