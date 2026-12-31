/// <reference path="../env.d.ts" />
import { baseURL, caseSensitive, description, exclude, title, trailingSlash } from "#hamur/seo/llms"
import { signature } from "#hamur/seo/sitemap"
import {
  defineCachedFunction,
  defineHandler,
  matchRouteRules,
  useLogger,
  useSiteConfig,
  type HamurEvent,
} from "hamur/server"
import { markdownPath, pathBelow } from "../llms/paths.ts"
import { llmsFullText, llmsText, type LlmsPage } from "../llms/text.ts"
import { pageInfo } from "../runtime/markdown.ts"
import type { SitemapUrl } from "../sitemap/xml.ts"
import { render } from "./render.ts"
import { sitemapLoop, sitemapUrls } from "./sitemap.ts"
import { diagnostic, disableIdleTimeout, tenantKey } from "hamur/server/internal"
import { HAMUR_W6412 } from "../diagnostics/HAMUR_W6412.ts"

const NEEDS_URL = "@hamur/seo: /llms.txt needs site.url (set site.url or HAMUR_SITE_URL)"
const CONCURRENCY = 8
const MANY = 500
const MARKDOWN = { "content-type": "text/markdown; charset=utf-8" }
const rules = Object.fromEntries(exclude.map((pattern) => [pattern, {}]))
const warned = new Set<string>()

interface Files {
  txt: string
  full: string
}

const failed = (event: HamurEvent, message: string, status = 500): Response => {
  useLogger(event).child({ name: "seo" }).error(message)
  return new Response(message, { status, headers: { "content-type": "text/plain; charset=utf-8" } })
}

class Unlisted {
  constructor(readonly response: Response) {}
}

// A render can finish on microtasks alone. setTimeout(0) waits a millisecond; workerd has no setImmediate without nodejs_compat.
const nextTask = () =>
  new Promise<void>((resolve) =>
    typeof setImmediate === "function" ? setImmediate(resolve) : void setTimeout(resolve, 0),
  )

const noindex = (headers: Headers): boolean =>
  /(^|[\s,])(noindex|none)([\s,]|$)/i.test(headers.get("x-robots-tag") ?? "")

async function each<T, R>(items: readonly T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const lane = async () => {
    while (next < items.length) {
      const at = next++
      results[at] = await work(items[at]!)
      await nextTask()
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, lane))
  return results
}

/** The app paths of the sitemap's URLs on the site's origin that `exclude` does not match. */
function listed(urls: readonly SitemapUrl[], origin: string): Array<{ path: string; url: string }> {
  const site = new URL(origin).origin
  return urls.flatMap(({ loc }) => {
    const url = new URL(loc)
    const path = url.origin === site ? pathBelow(url.pathname, baseURL) : undefined
    if (path === undefined || (exclude.length && matchRouteRules(rules, { path }, { caseSensitive }).patterns.length))
      return []
    return [{ path, url: loc }]
  })
}

const cachedFiles = defineCachedFunction(
  async (event: HamurEvent, origin: string): Promise<Files> => {
    const urls = await sitemapUrls(event)
    // thrown, so the cache keeps nothing
    if (urls instanceof Response) throw new Unlisted(urls)
    const site = useSiteConfig(event)
    const pages = listed(urls, origin)
    if (pages.length > MANY && !warned.has(origin)) {
      warned.add(origin)
      useLogger(event)
        .child({ name: "seo" })
        .warn(diagnostic(HAMUR_W6412, { pages: pages.length }))
    }
    const found = await each(pages, async ({ path, url }) => {
      const html = await render(path, "text/html")
      if (!html || html.status < 200 || html.status > 299 || noindex(html.headers)) return undefined
      const info = pageInfo(html.body)
      if (info.noindex) return undefined
      const markdown = await render(markdownPath(path), "text/markdown")
      const page: LlmsPage = {
        title: info.title ?? path,
        url,
        ...(info.description ? { description: info.description } : {}),
      }
      return { page, markdown: markdown && markdown.status >= 200 && markdown.status <= 299 ? markdown.body : "" }
    })
    const kept = found.filter((entry) => entry !== undefined)
    return {
      txt: llmsText(
        { title: title ?? site.name ?? new URL(origin).hostname, description: description ?? site.description },
        kept.map((entry) => entry.page),
      ),
      full: llmsFullText(kept.map((entry) => entry.markdown).filter((markdown) => markdown.trim() !== "")),
    }
  },
  {
    maxAge: 600,
    swr: false,
    staleIfError: 0,
    // a long list renders past the default 30 s
    maxResolveTime: 600,
    getKey: (event, origin) =>
      `llms:${signature}:${tenantKey(event)}:${origin}:${useSiteConfig(event).name}:${trailingSlash}:${title}:${description}:${exclude.join(",")}`,
  },
)

async function files(event: HamurEvent): Promise<Files | Response> {
  const { url: origin } = useSiteConfig(event)
  if (origin === undefined) return failed(event, NEEDS_URL)
  const loop = sitemapLoop(event)
  if (loop) return loop
  disableIdleTimeout(event)
  try {
    return await cachedFiles(event, origin)
  } catch (error) {
    // one fill can answer several requests, and a body is read once
    if (error instanceof Unlisted) return error.response.clone()
    return failed(event, `@hamur/seo: /llms.txt failed: ${error instanceof Error ? error.message : String(error)}`)
  }
}

export const llmsTxt = defineHandler({
  route: "/llms.txt",
  method: "GET",
  raw: true,
  async handler(_, { event }) {
    const result = await files(event)
    return result instanceof Response ? result : new Response(result.txt, { headers: MARKDOWN })
  },
})

export const llmsFullTxt = defineHandler({
  route: "/llms-full.txt",
  method: "GET",
  raw: true,
  async handler(_, { event }) {
    const result = await files(event)
    return result instanceof Response ? result : new Response(result.full, { headers: MARKDOWN })
  },
})
