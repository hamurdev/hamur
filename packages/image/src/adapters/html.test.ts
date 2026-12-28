import { expect, test } from "bun:test"
import { createHead, type RenderContext } from "hamur/adapter"
import { withBase } from "hamur/app"
import { render } from "../../../adapter-html/src/runtime/server.ts"
import { createImage } from "../runtime/image.ts"
import { createImgAttributes } from "../runtime/img.ts"
import { createPictureAttributes } from "../runtime/picture.ts"
import { createImg } from "./html-img.ts"
import { createPicture } from "./html-picture.ts"
import {
  ATTRIBUTES,
  PICTURE,
  PICTURE_PRELOAD_LINK,
  preloadLink,
  PRELOAD_ATTRIBUTES,
  PRELOAD_LINK,
  PICTURE_SNIPPET,
  SNIPPET,
  SRC,
  testEnvironment,
  testImgAttributes,
  testPictureAttributes,
} from "./test/support.ts"

const Img = createImg(testImgAttributes())
const Picture = createPicture(testPictureAttributes())

test("the conformance snippet renders one <img> with the attribute string of the other libraries", () => {
  expect(Img(SNIPPET)).toBe(`<img ${ATTRIBUTES}>`)
})

test("sizes as an object renders as its string form", () => {
  expect(Img({ ...SNIPPET, sizes: { sm: "100vw", md: "50vw" } })).toBe(`<img ${ATTRIBUTES}>`)
})

test("class and other attributes follow, a true attribute is bare and values are escaped", () => {
  expect(Img({ src: "/a.png", alt: 'a "b" & <c>', class: "hero", hidden: true, title: undefined })).toEndWith(
    'alt="a &quot;b&quot; &amp; &lt;c&gt;" loading="lazy" decoding="async" class="hero" hidden>',
  )
})

test("fetchpriority is a lower-case attribute", () => {
  expect(Img({ ...SNIPPET, fetchpriority: "high" })).toContain(' decoding="async" fetchpriority="high">')
})

test("Picture renders one webp <source> and the img in the format of a PNG source", () => {
  expect(Picture(PICTURE_SNIPPET)).toBe(PICTURE)
})

test("Picture puts other attributes on the img and renders the img alone for a provider with no formats", () => {
  expect(Picture({ ...PICTURE_SNIPPET, class: "hero" })).toBe(
    PICTURE.replace('decoding="async">', 'decoding="async" class="hero">'),
  )
  expect(Picture({ ...PICTURE_SNIPPET, provider: "none" })).toBe(
    '<img src="/a.png" width="300" height="200" alt="" loading="lazy" decoding="async">',
  )
})

test("custom renders the app's string from the computed src with string attributes and isLoaded false", () => {
  expect(
    Img({ ...SNIPPET, custom: ({ src, isLoaded }) => `<div data-src="${src}" data-loaded="${isLoaded}"></div>` }),
  ).toBe(`<div data-src="${SRC}" data-loaded="false"></div>`)
  expect(Img({ src: "/a.png", alt: "", custom: ({ imgAttrs }) => JSON.stringify(imgAttrs) })).toBe(
    '{"src":"/_hamur/image/v_aaaaaaaa/a.png.webp","width":"1200","height":"800","alt":"","loading":"lazy","decoding":"async"}',
  )
})

async function page(component: () => string): Promise<{ body: string; head: ReturnType<typeof createHead> }> {
  const head = createHead()
  const context = {
    url: new URL("http://localhost/"),
    route: { path: "/" },
    tree: { components: [{ id: "page", component }] },
    payload: {},
    head,
    app: {},
    stream: false,
    baseURL: "/",
    href: (to: string) => withBase(to, "/"),
  } as unknown as RenderContext
  return { body: String((await render(context)).body).replace(/<!--\/?hamur-(?:page|layout)-->/g, ""), head }
}

test("preload makes the img eager and high and pushes one preload link, also for two Img of one src", async () => {
  const one = await page(() => Img({ ...SNIPPET, preload: true }))
  expect(one.body).toBe(`<img ${PRELOAD_ATTRIBUTES}>`)
  expect(preloadLink(one.head.render().head)).toMatchObject(PRELOAD_LINK)
  const two = await page(() => Img({ ...SNIPPET, preload: true }) + Img({ ...SNIPPET, preload: true }))
  expect(preloadLink(two.head.render().head)).toMatchObject(PRELOAD_LINK)
})

test("Picture with preload preloads its first source with type", async () => {
  const { head } = await page(() => Picture({ ...PICTURE_SNIPPET, preload: true }))
  expect(preloadLink(head.render().head)).toMatchObject(PICTURE_PRELOAD_LINK)
})

test("placeholder paints a background and placeholderClass adds a class; the app's style wins and neither is an attribute", () => {
  const html = Img({
    ...SNIPPET,
    placeholder: "data:image/png;base64,AAAA",
    placeholderClass: "blur",
    class: "hero",
    style: "background-size: contain",
  })
  expect(html).toContain(' class="hero blur"')
  expect(html).toContain(
    'style="background-image: url(&quot;data:image/png;base64,AAAA&quot;); background-size: cover; background-position: center; background-repeat: no-repeat; background-size: contain"',
  )
  expect(html).not.toContain("placeholder")
  expect(Picture({ ...PICTURE_SNIPPET, placeholder: "/blur.png" })).toContain(
    "background-image: url(&quot;/blur.png&quot;)",
  )
})

test.each([
  ["/../x.jpg", "dot segment", "hamur"],
  ["/./x.jpg", "dot segment", "hamur"],
  ["/%2e%2E/x.jpg", "dot segment", "hamur"],
  ["/100%.jpg", "invalid percent encoding", "hamur"],
  ["/dir%2Fx.jpg", "invalid path separator", "hamur"],
  ["/dir\\x.jpg", "invalid path separator", "hamur"],
  ["/%61pp/_https/photo.jpg", "reserved path after decoding", "hamur"],
  ["/%5Fhttp/x.jpg", "reserved path after decoding", "hamur"],
  ["/cdnb/x.jpg", "outside alias target", "hamur"],
  ["/cdn/../ab/x.jpg", "outside alias target", "hamur"],
  ["https://", "invalid URL", "none"],
  ["http://a b/x.jpg", "invalid URL", "hamur"],
  ["/host:bad/x.jpg", "invalid URL", "hamur"],
  [{ src: "https://[", width: 128, height: 64, format: "jpeg" }, "invalid URL", "hamur"],
] as const)("Img and Picture can render and preload %s", async (input, reason, provider) => {
  const src = typeof input === "string" ? input : input.src
  const warnings: string[] = []
  const env = testEnvironment((message) => warnings.push(message))
  env.options.provider = provider
  env.options.baseURL = "/app/"
  env.options.alias = { "/cdn": "https://cdn.example/a", "/host": "https://cdn.example" }
  const api = createImage(env)
  const attributes = createImgAttributes(api)
  const img = createImg(attributes)
  const picture = createPicture(createPictureAttributes(attributes, env))
  const props = { src: input, width: 64, alt: "", preload: true }
  for (const component of [img, picture]) {
    const { body, head } = await page(() => component(props))
    const link = preloadLink(head.render().head)
    expect(body).toContain("<img ")
    expect(link.rel).toBe("preload")
    expect(body).toStartWith(`<img src="${src}" width="64"`)
    expect(body).not.toContain("srcset")
    expect(link.href).toBe(src)
    expect(link).not.toHaveProperty("imagesrcset")
  }
  expect(api.getImage(input).url).toBe(src)
  const sizes = api.getSizes(input, { width: 64, sizes: "100vw" })
  expect(sizes).toEqual(typeof input === "string" ? { src, width: 64 } : { src, width: 64, height: 32 })
  expect(api.getMeta(src)).toBeUndefined()
  if (typeof input !== "string") expect(api.getMeta(input)).toBe(input)
  const kind = reason === "invalid URL" ? "remote" : "local"
  expect(warnings).toEqual([`[image] ${kind} image ${JSON.stringify(src)}: ${reason}; served untransformed`])
})
