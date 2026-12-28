import { wrapperDocument } from "../document.ts"
import type { RasterJob } from "./job.ts"

const VOID = /^(area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/i
const ATTRIBUTE = /(\s+)([^\s=/>]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/g
const AMPERSAND = /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)/gi
const NAMED: Record<string, string> = {
  nbsp: "&#160;",
  copy: "&#169;",
  reg: "&#174;",
  mdash: "&#8212;",
  ndash: "&#8211;",
  hellip: "&#8230;",
  middot: "&#183;",
}

/** HTML template markup in the SVG's foreignObject. CSS is raw text in HTML. */
export function toXhtml(html: string): string {
  const opening = /<!--[\s\S]*?-->|<([a-z][\w:.-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/gi
  const styleEnd = /<\/style\s*>/gi
  let out = ""
  let at = 0
  for (let match; (match = opening.exec(html));) {
    const [tag, name, attributes] = match
    out += entities(html.slice(at, match.index))
    at = opening.lastIndex
    if (!name) {
      out += tag
      continue
    }
    const attrs = attributes!.replace(ATTRIBUTE, (_, space, key, value: string | undefined) => {
      const quoted = value?.startsWith('"') || value?.startsWith("'") ? value : '"' + (value ?? "") + '"'
      return space + key + "=" + entities(quoted).replaceAll("<", "&lt;")
    })
    out += "<" + name + (VOID.test(name) ? attrs.replace(/\/$/, "").trimEnd() + "/" : attrs) + ">"
    if (name.toLowerCase() === "style") {
      styleEnd.lastIndex = at
      const end = styleEnd.exec(html)
      if (end) {
        out += html.slice(at, end.index).replaceAll("&", "&amp;").replaceAll("<", "&lt;") + end[0]
        at = opening.lastIndex = styleEnd.lastIndex
      }
    }
  }
  return out + entities(html.slice(at))
}

function entities(text: string): string {
  return text
    .replace(/&([a-z]+);/gi, (entity, name: string) =>
      Object.hasOwn(NAMED, name.toLowerCase()) ? NAMED[name.toLowerCase()]! : entity,
    )
    .replace(AMPERSAND, "&amp;")
}

/** The image where no browser rasterises it, the wrapper document as XHTML in a `<foreignObject>` of a `width` × `height` `<svg>`. */
export function svgImage(job: RasterJob, origin: string): Uint8Array {
  const document = wrapperDocument({
    html: job.html,
    width: job.width,
    height: job.height,
    origin,
    baseURL: job.baseURL,
  })
    .replace(/^<!doctype html>/i, "")
    .replace("<html>", '<html xmlns="http://www.w3.org/1999/xhtml">')
  const size = `width="${job.width}" height="${job.height}"`
  return new TextEncoder().encode(
    `<svg xmlns="http://www.w3.org/2000/svg" ${size} viewBox="0 0 ${job.width} ${job.height}"><foreignObject x="0" y="0" ${size}>${toXhtml(document)}</foreignObject></svg>`,
  )
}
