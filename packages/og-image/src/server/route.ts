import { inFlight } from "hamur/server/internal"
import type { OgImageRuntime } from "../build/templates.ts"
import { wrapperDocument } from "../document.ts"
import { withFonts, type OgFontData } from "../fonts.ts"
import { isPng, type RasterJob } from "../raster/job.ts"
import { LOAD_TIMEOUT } from "../raster/limit.ts"
import { svgImage } from "../raster/svg.ts"
import type { OgHtml, OgTemplateContext } from "../template.ts"
import {
  decodeParams,
  IMAGE_PREFIX,
  imageVersion,
  MAX_URL_LENGTH,
  pagePathOf,
  parseImageFile,
  signedText,
} from "../url.ts"
import { verifySignature } from "./sign.ts"

/** What the route calls: a `.ts` template, or a component rendered by the adapter, which is asynchronous. */
export type OgRouteTemplate = (
  props: Record<string, unknown>,
  context: OgTemplateContext,
) => string | OgHtml | Promise<string | OgHtml>

export interface OgRouteContext {
  config: OgImageRuntime
  dev: boolean
  /** `HAMUR_OG_SECRET` while `ogImage.runtime` is set outside `hamur dev`; without it only the dev forms are answered. */
  secret?: string
  template(name: string, request: { page: string; origin: string }): Promise<OgRouteTemplate | undefined>
  site: OgTemplateContext["site"]
  /** The fonts `ogImage.fonts` and `ogImage.emoji` resolved at build, written in front of the template's HTML. */
  fonts?: OgFontData
  /** The preset's rasteriser of `.png` images; `undefined`, or `undefined` bytes, answer SVG. */
  rasterise?(job: RasterJob): Promise<Uint8Array | undefined>
  /** The `cache` storage mount, read and written under `og:<s>`; `hamur dev` has none. */
  cache?: { get(key: string): Promise<Uint8Array | undefined>; set(key: string, bytes: Uint8Array): Promise<void> }
}

const SIGNATURE = /^[0-9a-f]{64}$/
const IMMUTABLE = "public, max-age=31536000, immutable"

/** A rendered image; `unstored` is what its cache write threw, which only the request that rendered it answers. */
type Rendered = { bytes: Uint8Array; cacheControl: string; unstored?: { error: unknown } } | undefined

const renders = inFlight<Rendered>()
const joinable = new Map<string, number>()

/** `renders`, but a run older than `LOAD_TIMEOUT` is joined no more: a template or a store that never settles would hold its key for good. */
function sharedRender(key: string, start: () => Promise<Rendered>): Promise<Rendered> {
  let since = joinable.get(key)
  if (since === undefined || performance.now() - since >= LOAD_TIMEOUT) joinable.set(key, (since = performance.now()))
  return renders(`${since} ${key}`, () =>
    start().finally(() => {
      if (joinable.get(key) === since) joinable.delete(key)
    }),
  )
}

function text(status: number, body: string, head: boolean): Response {
  return new Response(head ? null : body, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", "x-content-type-options": "nosniff" },
  })
}

/** The template's HTML; what it throws is rethrown naming the page and the template. */
export async function runTemplate(
  template: OgRouteTemplate,
  props: Record<string, unknown>,
  site: OgTemplateContext["site"],
  page: string,
  name: string,
): Promise<string> {
  try {
    return String(await template(props, { site }))
  } catch (error) {
    throw new Error(
      `og-image: ${page}: template ${JSON.stringify(name)} threw: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    )
  }
}

/** `cacheControl` is `immutable` for an image its URL names, `no-store` for an SVG in place of a PNG and in `hamur dev`. */
function imageAnswer(bytes: Uint8Array, head: boolean, cacheControl: string, origin: string): Response {
  const png = isPng(bytes)
  return new Response(head ? null : new Uint8Array(bytes), {
    headers: {
      "content-type": png ? "image/png" : "image/svg+xml",
      "cache-control": cacheControl,
      "x-content-type-options": "nosniff",
      ...(png
        ? {}
        : {
            "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; img-src data: ${origin}; font-src data:`,
          }),
    },
  })
}

/**
 * `GET <baseURL>_hamur/og/<page>.<v>.<ext>`. Outside `hamur dev` the signature `s` is checked first, in constant time; only a
 * URL the server signed reaches the decoding of `p` and the template. Props reach the template as the page passed them: the template
 * escapes them, or writes its HTML with `html`.
 */
export async function answerImage(request: Request, context: OgRouteContext): Promise<Response> {
  const head = request.method === "HEAD"
  const url = new URL(request.url)
  const prefix = `${context.config.baseURL}${IMAGE_PREFIX}`
  if (!url.pathname.startsWith(prefix)) return text(404, "og-image: not found", head)
  if (url.pathname.length + url.search.length > MAX_URL_LENGTH)
    return text(414, `og-image: the image URL is over ${MAX_URL_LENGTH} characters`, head)
  const p = url.searchParams.get("p") ?? ""
  const s = url.searchParams.get("s") ?? ""
  if (!context.dev) {
    if (context.secret === undefined) return text(404, "og-image: not found", head)
    if (!SIGNATURE.test(s)) return text(403, "og-image: bad signature", head)
  }
  const file = parseImageFile(url.pathname.slice(prefix.length))
  if (!file) return text(404, "og-image: not found", head)
  if (!context.dev && !(await verifySignature(signedText(file.page, file.v, file.ext, p), s, context.secret!)))
    return text(403, "og-image: bad signature", head)
  if (file.ext === "html" && !context.dev) return text(404, "og-image: not found", head)

  const params = decodeParams(p)
  if (!params) return text(404, "og-image: not found", head)
  const [name, props, width, height] = params
  const version = Object.hasOwn(context.config.versions, name) ? context.config.versions[name] : undefined
  if (
    version === undefined ||
    imageVersion({ page: file.page, template: name, version, props, width, height }) !== file.v
  )
    return text(404, "og-image: not found", head)
  const cache = file.ext === "html" ? undefined : context.cache
  const key = `og:${s}`
  const cached = await cache?.get(key)
  if (cached) return imageAnswer(cached, head, IMMUTABLE, url.origin)
  const markup = async () => {
    const template = await context.template(name, { page: file.page, origin: url.origin })
    if (!template) return undefined
    return withFonts(await runTemplate(template, props, context.site, pagePathOf(file.page), name), context.fonts)
  }
  const image = async (): Promise<Rendered> => {
    const html = await markup()
    if (html === undefined) return undefined
    const job: RasterJob = {
      html,
      width,
      height,
      baseURL: context.config.baseURL,
      page: pagePathOf(file.page),
      template: name,
    }
    const rasterised = file.ext === "png" ? await context.rasterise?.(job) : undefined
    const png = rasterised !== undefined && isPng(rasterised) ? rasterised : undefined
    const bytes = png ?? svgImage(job, url.origin)
    const lasting = !context.dev && (png !== undefined || file.ext === "svg")
    let unstored: { error: unknown } | undefined
    try {
      if (lasting) await cache?.set(key, bytes)
    } catch (error) {
      unstored = { error }
    }
    return { bytes, cacheControl: lasting ? IMMUTABLE : "no-store", ...(unstored ? { unstored } : {}) }
  }
  if (file.ext !== "html") {
    // the template and the rasteriser read the request's origin
    let started = context.dev
    const made = await (context.dev
      ? image()
      : sharedRender(`${url.origin} ${key}`, () => {
          started = true
          return image()
        }))
    if (!made) return text(404, "og-image: not found", head)
    if (started && made.unstored) throw made.unstored.error
    return imageAnswer(made.bytes, head, made.cacheControl, url.origin)
  }
  const html = await markup()
  if (html === undefined) return text(404, "og-image: not found", head)
  const document = wrapperDocument({ html, width, height, origin: url.origin, baseURL: context.config.baseURL })
  return new Response(head ? null : document, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; img-src data: ${url.origin}; font-src data:`,
      "x-content-type-options": "nosniff",
    },
  })
}
