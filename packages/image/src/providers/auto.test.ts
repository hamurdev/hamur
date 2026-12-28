import { afterEach, expect, test } from "bun:test"
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import type { HamurContext } from "hamur/kit"
import { buildFixture, type Fixture } from "../../../../tests/utils/app.ts"
import { compileDomain, matchesDomain } from "../domains.ts"
import imageModule from "../index.ts"
import { resolveProvider } from "../build/endpoint.ts"
import { mergeImages, netlifyImages, qualities, remoteImages, vercelImages } from "../build/platform.ts"
import { resolveOptions, type ResolveEnvironment } from "../options.ts"
import { createImage } from "../runtime/image.ts"
import type {
  ImageBuildOptions,
  ImageOptions,
  ImageProvider,
  ImageProviderName,
  ImageRuntimeOptions,
} from "../types.ts"
import cloudflare from "./cloudflare.ts"
import netlify from "./netlify.ts"
import none from "./none.ts"
import { createHamurProvider } from "./hamur-url.ts"
import { createVercelProvider } from "./vercel-url.ts"

const TIMEOUT = 120_000
const env: ResolveEnvironment = { rootDir: "/app", publicDirs: ["/app/public"], exists: () => true }

const built = (input: Record<string, unknown>): ImageBuildOptions => ({
  ...resolveOptions(input, env),
  provider: "hamur" as ImageProviderName,
})
const on = (preset: string, dev = false): HamurContext => ({ options: { preset, dev } }) as HamurContext

function urlOn(preset: string, input: Record<string, unknown> = {}, baseURL = "/"): string {
  const resolved = resolveOptions(input, env)
  const provider = resolveProvider(resolved.provider, on(preset))
  const options: ImageRuntimeOptions = {
    baseURL,
    provider,
    providers: Object.fromEntries(
      Object.entries(resolved.providers).map(([name, { file, options: own }]) => [
        name,
        { ...(file === undefined ? {} : { file }), options: own },
      ]),
    ),
    presets: resolved.presets,
    screens: resolved.screens,
    densities: resolved.densities,
    widths: resolved.widths,
    format: resolved.format,
    ...(resolved.quality === undefined ? {} : { quality: resolved.quality }),
    domains: resolved.domains,
    alias: resolved.alias,
  }
  const providers: Record<string, ImageProvider> = {
    hamur: createHamurProvider({}),
    none,
    vercel: createVercelProvider(resolved.widths),
    netlify,
    cloudflare,
  }
  return createImage({ options, sources: {}, providers }).getImage("/a.jpg", { width: 300 }).url
}

test("auto is hamur on bun, node, static and cloudflare, the platform service on vercel and netlify, and hamur under hamur dev", () => {
  for (const preset of ["bun", "node", "static", "cloudflare"])
    expect<string>(resolveProvider("auto", on(preset))).toBe("hamur")
  for (const preset of ["vercel", "netlify"]) expect<string>(resolveProvider("auto", on(preset))).toBe(preset)
  expect<string>(resolveProvider("auto", on("vercel", true))).toBe("hamur")
  expect<string>(resolveProvider("auto", on("netlify", true))).toBe("hamur")
  expect<string>(resolveProvider("cloudflare", on("bun"))).toBe("cloudflare")
  expect<string>(resolveProvider("none", on("vercel"))).toBe("none")
})

test("getImage('/a.jpg', { width: 300 }) rounds to 384 and gives each preset's URL form", () => {
  expect(urlOn("bun")).toBe("/_hamur/image/w_384/a.jpg.webp")
  expect(urlOn("node")).toBe("/_hamur/image/w_384/a.jpg.webp")
  expect(urlOn("vercel")).toBe("/_vercel/image?url=%2Fa.jpg&w=384&q=75")
  expect(urlOn("netlify")).toBe("/.netlify/images?url=%2Fa.jpg&w=384")
  expect(urlOn("cloudflare", { provider: "cloudflare" })).toBe("/cdn-cgi/image/width=384,format=auto/a.jpg")
})

test("quality, a format, a fit and a base URL reach each service's own parameters", () => {
  const image = (provider: string, modifiers: Record<string, unknown>, baseURL = "/") => {
    const resolved = resolveOptions({ provider }, env)
    const options = {
      baseURL,
      provider,
      providers: {},
      presets: {},
      screens: resolved.screens,
      densities: resolved.densities,
      widths: resolved.widths,
      format: ["avif", "webp"],
      domains: [],
      alias: {},
    } as ImageRuntimeOptions
    return createImage({
      options,
      sources: {},
      providers: { vercel: createVercelProvider(resolved.widths), netlify, cloudflare },
    }).getImage("/a.jpg", modifiers as never).url
  }
  const wide = { width: 600, height: 300, fit: "inside", format: "avif", quality: 60 }
  expect(image("vercel", wide)).toBe("/_vercel/image?url=%2Fa.jpg&w=640&q=60")
  expect(image("netlify", wide)).toBe("/.netlify/images?url=%2Fa.jpg&w=640&h=320&fit=contain&fm=avif&q=60")
  expect(image("cloudflare", wide)).toBe("/cdn-cgi/image/width=640,height=320,fit=contain,quality=60,format=avif/a.jpg")
  expect(image("netlify", { width: 64, format: "jpeg" })).toBe("/.netlify/images?url=%2Fa.jpg&w=64&fm=jpg")
  expect(image("vercel", { width: 64 }, "/app/")).toBe("/_vercel/image?url=%2Fapp%2Fa.jpg&w=64&q=75")
  expect(image("cloudflare", { width: 64 }, "/app/")).toBe("/cdn-cgi/image/width=64,format=auto/app/a.jpg")
  expect(image("vercel", {})).toBe("/a.jpg")
})

test("a remote source is the url of Vercel and Netlify and the tail of Cloudflare's path", () => {
  const options = {
    baseURL: "/",
    provider: "vercel",
    providers: {},
    presets: {},
    screens: {},
    densities: [1],
    widths: [640],
    format: ["webp"],
    domains: ["cdn.example.com"],
    alias: {},
  } as unknown as ImageRuntimeOptions
  const url = (provider: ImageProvider, name: string, src = "https://cdn.example.com/a.jpg?x=1") =>
    createImage({ options: { ...options, provider: name }, sources: {}, providers: { [name]: provider } }).getImage(
      src,
      { width: 640 },
    ).url
  expect(url(createVercelProvider([640]), "vercel")).toBe(
    "/_vercel/image?url=https%3A%2F%2Fcdn.example.com%2Fa.jpg%3Fx%3D1&w=640&q=75",
  )
  expect(url(netlify, "netlify")).toBe("/.netlify/images?url=https%3A%2F%2Fcdn.example.com%2Fa.jpg%3Fx%3D1&w=640")
  expect(url(netlify, "netlify", "https://CDN.example.com:443/a.jpg?x=1")).toBe(url(netlify, "netlify"))
  expect(url(cloudflare, "cloudflare")).toBe("/cdn-cgi/image/width=640,format=auto/https://cdn.example.com/a.jpg?x=1")
})

test("domains and alias targets become Vercel remotePatterns and anchored Netlify expressions", () => {
  const options = built({
    domains: [
      "images.example.com",
      "*.example.org",
      "**.cdn.example.net",
      "http://cdn.example.com:8080/img/**",
      "https://cms.example.com/uploads/*",
    ],
    alias: { "/cms": "https://cms2.example.com/files/" },
  })
  expect(
    (vercelImages(options).remotePatterns as Array<{ protocol: string; port: string }>).map(({ protocol, port }) => [
      protocol,
      port,
    ]),
  ).toEqual([
    ["https", ""],
    ["https", ""],
    ["https", ""],
    ["http", "8080"],
    ["https", ""],
    ["https", ""],
  ])
  const expressions = remoteImages(options).map((source) => new RegExp(source))
  const allowed = (url: string) => expressions.some((expression) => expression.test(url))
  for (const url of [
    "https://images.example.com/a/b.jpg?x=1",
    "https://a.example.org/x.png",
    "https://a.b.cdn.example.net/x.png",
    "http://cdn.example.com:8080/img/a/b.png",
    "https://cms.example.com/uploads/a.png",
    "https://cms2.example.com/files/a/b.png",
  ]) {
    expect([url, allowed(url)]).toEqual([url, true])
  }
  for (const url of [
    "https://images.example.com.evil.test/a.jpg",
    "http://images.example.com/a.jpg",
    "https://a.b.example.org/x.png",
    "https://cdn.example.net/x.png",
    "http://cdn.example.com/img/a.png",
    "https://cms.example.com/uploads/a/b.png",
    "https://cms2.example.com/other/a.png",
    "https://evilimages.example.com/a.jpg",
  ]) {
    expect([url, allowed(url)]).toEqual([url, false])
  }
})

test("vercelImages holds the widths, the formats avif and webp as MIME types and no legacy domains", () => {
  const options = built({ widths: [320, 640], format: ["avif", "jpeg", "webp"] })
  expect(vercelImages(options)).toEqual({
    sizes: [320, 640],
    domains: [],
    remotePatterns: [],
    formats: ["image/avif", "image/webp"],
    qualities: [75],
    minimumCacheTTL: 14400,
  })
  expect(netlifyImages(options)).toEqual({ remote_images: [] })
})

const fixtures: Fixture[] = []

afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((fixture) => fixture.close()))
})

async function builtOn(
  preset: string,
  config: Record<string, unknown>,
  prepare?: (root: string) => Promise<void>,
): Promise<Fixture> {
  const fixture = await buildFixture("image-endpoint", {
    preset,
    config: (({ image, ...rest }: Record<string, unknown>) =>
      ({ ...rest, use: [imageModule((image ?? {}) as ImageOptions)] }) as never)(config),
    ...(prepare ? { prepare } : {}),
  })
  fixtures.push(fixture)
  return fixture
}

test(
  "a vercel build writes images.sizes from the widths, merges vercel.config.images under Hamur's keys, and has no hamur route or variants",
  async () => {
    const app = await builtOn("vercel", {
      vercel: { config: { images: { sizes: [1], minimumCacheTTL: 60, dangerouslyAllowSVG: true } } },
      image: { widths: [320, 640], format: ["avif", "webp"], domains: ["cdn.example.com"] },
    })
    const config = await Bun.file(join(app.root, ".vercel/output/config.json")).json()
    expect(config.images).toEqual({
      sizes: [1, 320, 640],
      domains: [],
      remotePatterns: [{ protocol: "https", hostname: "^cdn\\.example\\.com$", port: "", pathname: "^/.*$" }],
      formats: ["image/avif", "image/webp"],
      qualities: [75],
      minimumCacheTTL: 14400,
      dangerouslyAllowSVG: true,
    })
    expect(await Bun.file(join(app.root, ".vercel/output/static/_hamur/image")).exists()).toBe(false)
    expect(await Bun.file(join(app.root, ".output/server/index.mjs")).text()).not.toContain("_hamur/image")
  },
  TIMEOUT,
)

test(
  "a netlify build writes images.remote_images from domains and alias targets and merges netlify.config.images",
  async () => {
    const app = await builtOn("netlify", {
      netlify: { config: { images: { remote_images: ["x"], other: 1 } } },
      image: { domains: ["cdn.example.com"], alias: { "/cms": "https://cms.example.com/uploads" } },
    })
    const config = await Bun.file(join(app.root, ".netlify/v1/config.json")).json()
    expect(config).toEqual({
      images: {
        remote_images: [
          "x",
          "^https://cdn\\.example\\.com/.*(?:\\?.*)?$",
          "^https://cms\\.example\\.com/uploads/.*(?:\\?.*)?$",
        ],
        other: 1,
      },
    })
  },
  TIMEOUT,
)

test(
  "a netlify build keeps the other keys of an existing .netlify/v1/config.json and writes nothing when there are no images",
  async () => {
    const existing = JSON.stringify({ functions: { directory: "x" }, images: { remote_images: ["old"], other: 1 } })
    const prepare = async (root: string) => {
      await mkdir(join(root, ".netlify/v1"), { recursive: true })
      await writeFile(join(root, ".netlify/v1/config.json"), existing)
    }
    const app = await builtOn("netlify", { image: { domains: ["cdn.example.com"] } }, prepare)
    expect(await Bun.file(join(app.root, ".netlify/v1/config.json")).json()).toEqual({
      functions: { directory: "x" },
      images: { remote_images: ["^https://cdn\\.example\\.com/.*(?:\\?.*)?$"], other: 1 },
    })
    const bare = await builtOn("netlify", { image: { provider: "hamur" } }, prepare)
    expect(await Bun.file(join(bare.root, ".netlify/v1/config.json")).text()).toBe(existing)
  },
  TIMEOUT,
)

test(
  "an explicit hamur provider on vercel writes no platform images",
  async () => {
    const app = await builtOn("vercel", { image: { provider: "hamur" } })
    expect((await Bun.file(join(app.root, ".vercel/output/config.json")).json()).images).toBeUndefined()
  },
  TIMEOUT,
)

test("a source smaller than every width keeps Vercel on a listed width, and a width past the list takes the last", () => {
  const widths = [320, 640, 1024]
  const options = {
    baseURL: "/",
    provider: "vercel",
    providers: {},
    presets: {},
    screens: {},
    densities: [1],
    widths,
    format: ["webp"],
    domains: [],
    alias: {},
  } as unknown as ImageRuntimeOptions
  const api = createImage({
    options,
    sources: { "/small.jpg": [500, 300, "jpeg", "3f9a01c2"] },
    providers: { vercel: createVercelProvider(widths) },
  })
  expect(api.getImage("/small.jpg", { width: 640 }).url).toBe("/_vercel/image?url=%2Fsmall.jpg&w=640&q=75")
  expect(api.getImage("/small.jpg", { width: 400 }).url).toBe("/_vercel/image?url=%2Fsmall.jpg&w=640&q=75")
  for (const url of [
    api.getSizes("/small.jpg", { width: 300 }).src,
    api.getSizes("/small.jpg", { width: 300 }).srcset!,
    api.getSizes("/small.jpg", { sizes: "100vw" }).srcset!,
  ]) {
    for (const match of url.matchAll(/w=(\d+)/g)) expect(widths).toContain(Number(match[1]))
  }
})

test("Vercel qualities hold the default, image.quality and each preset's", () => {
  expect(qualities(built({}))).toEqual([75])
  expect(
    qualities(
      built({ quality: 60, presets: { hero: { modifiers: { quality: 90 } }, thumb: { modifiers: { width: 64 } } } }),
    ),
  ).toEqual([60, 75, 90])
})

test("Vercel qualities hold the literals the app's source uses", () => {
  expect(qualities(built({ quality: 60 }), [90, 40, 60])).toEqual([40, 60, 75, 90])
  expect(vercelImages(built({}), [90]).qualities).toEqual([75, 90])
})

test("mergeImages keeps the app's array entries beside Hamur's and lets Hamur's scalars win", () => {
  const merged = mergeImages(
    { sizes: [1], remotePatterns: [{ hostname: "a" }], minimumCacheTTL: 60, extra: { a: 1 } },
    { sizes: [320, 1], remotePatterns: [], minimumCacheTTL: 14400, extra: { b: 2 } },
  )
  expect(merged).toEqual({
    sizes: [1, 320],
    remotePatterns: [{ hostname: "a" }],
    minimumCacheTTL: 14400,
    extra: { a: 1, b: 2 },
  })
})

test("an alias target with a query, a fragment or credentials is refused and a path-only target gives its path below", () => {
  for (const target of [
    "https://cms.example.com/u?x=1",
    "https://cms.example.com/u#a",
    "https://user:pw@cms.example.com/u",
  ]) {
    expect(() => resolveOptions({ alias: { "/cms": target } }, env)).toThrow(
      `image.alias["/cms"] "${target}" must not hold a query string, a fragment or credentials`,
    )
  }
  expect(vercelImages(built({ alias: { "/cms": "https://cms.example.com:8443" } })).remotePatterns).toEqual([
    { protocol: "https", hostname: "^cms\\.example\\.com$", port: "8443", pathname: "^/.*$" },
  ])
})

test("Netlify and the endpoint agree on the scheme and wildcard host labels", () => {
  for (const [pattern, href, allowed] of [
    ["*.example.com", "https://a.example.com/x.png", true],
    ["**.example.com", "https://other.test/x.example.com/y.png", false],
    ["*.example.com", "https://localhost/x.example.com/y.png", false],
    ["**.example.com", "https://a.test?q=b.example.com/y.png", false],
    ["*.example.com", "https://a.test#b.example.com/y.png", false],
    ["**.example.com", "https://a.b.example.com/x.png", true],
    ["*.example.com", "https://a.b.example.com/x.png", false],
    ["**.example.com", "http://a.example.com/x.png", false],
    ["http://*.example.com:8080/a/**", "http://a.example.com:8080/a/b?c", true],
  ] as const) {
    const source = remoteImages({ domains: [pattern], alias: {} })[0]!
    expect(matchesDomain(compileDomain(pattern), new URL(href))).toBe(allowed)
    expect(new RegExp(source).test(href)).toBe(allowed)
  }
})

test(
  "the built Vercel patterns match URL components like Netlify and the endpoint",
  async () => {
    const cases = [
      ["cdn.example.com", "https://cdn.example.com/a.jpg", true],
      ["cdn.example.com", "https://cdnXexample.com/a.jpg", false],
      ["cdn.example.com", "https://othercdn.example.com/a.jpg", false],
      ["*.example.com", "https://a.example.com/a.jpg", true],
      ["*.example.com", "https://a.b.example.com/a.jpg", false],
      ["**.example.com", "https://a.b.example.com/a.jpg", true],
      ["**.example.com", "https://other.test/x.example.com/a.jpg", false],
      ["**.example.com", "https://example.com/a.jpg", false],
      ["http://*.example.com:8080/a/**", "http://a.example.com:8080/a/b/c.png?v=1", true],
      ["http://*.example.com:8080/a/**", "http://a.example.com/a/b/c.png", false],
      ["https://img.example.com/f.v1/*", "https://img.example.com/f.v1/a.jpg", true],
      ["https://img.example.com/f.v1/*", "https://img.example.com/f.v1/sub/a.jpg", false],
      ["https://img.example.com/f.v1/*", "https://img.example.com/fXv1/a.jpg", false],
    ] as const
    const domains = [...new Set(cases.map(([pattern]) => pattern))]
    const image = { domains, alias: { "/cms": "https://assets.example.org/uploads" } }
    const app = await builtOn("vercel", { image })
    const config = await Bun.file(join(app.root, ".vercel/output/config.json")).json()
    const patterns = config.images.remotePatterns
    const netlifySources = remoteImages(image)
    for (const [pattern, href, expected] of cases) {
      const i = domains.indexOf(pattern)
      const url = new URL(href)
      expect(matchesDomain(compileDomain(pattern), url)).toBe(expected)
      expect(new RegExp(netlifySources[i]!).test(url.href)).toBe(expected)
      const { protocol, hostname, port, pathname } = patterns[i]
      expect(
        protocol + ":" === url.protocol &&
          port === url.port &&
          new RegExp(hostname).test(url.hostname) &&
          new RegExp(pathname).test(url.pathname),
      ).toBe(expected)
    }
    const alias = patterns.at(-1)
    expect(new RegExp(alias.hostname).test("assets.example.org")).toBe(true)
    expect(new RegExp(alias.pathname).test("/uploads/a/b.jpg")).toBe(true)
    expect(new RegExp(alias.pathname).test("/other/uploads/a.jpg")).toBe(false)
  },
  TIMEOUT,
)
