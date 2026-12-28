import type { ImageProviderContext } from "../types.ts"

export interface BuiltInContext extends ImageProviderContext {
  remote?: URL
  path?: string
}

export const MAX_SIZE = 16384

export const hamurWidths = (widths: number[]): number[] => widths.filter((width) => width <= MAX_SIZE)

export const RESERVED = /^_https?\//

export const REMOTE = /^https?:\/\//i

/** The `hamur` provider's route below `baseURL` unless `image.endpoint.path` names another. */
export const IMAGE_ROUTE = "_hamur/image/"

/** `app.buildAssetsDir` below `baseURL` unless the build wrote another into the options. */
export const ASSETS_DIR = "_hamur/"

/** A provider that embeds a path needs it relative to the app base. */
export function localPath(src: string, baseURL: string): string {
  return src.startsWith(baseURL) ? src.slice(baseURL.length) : src.replace(/^\/+/, "")
}

/** Decoded segments, or the reason this cannot name a local file. */
export function sourceSegments(encoded: string): string[] | string {
  let segments: string[]
  try {
    segments = encoded.split("/").map(decodeURIComponent)
  } catch {
    return "invalid percent encoding"
  }
  for (const part of segments) {
    if (part === "." || part === "..") return "dot segment"
    if (/[/\\]/.test(part)) return "invalid path separator"
    if (part.includes("\0")) return "null character"
  }
  return segments
}

/** File names index the source table. Providers receive the corresponding URL path. */
export function localSource(src: string, baseURL: string) {
  const raw = src.split(/[?#]/, 1)[0]!.replace(/^\/+/, "/")
  const parts = sourceSegments(raw)
  if (typeof parts === "string") return { reason: parts }
  if (!raw.isWellFormed()) return { reason: "invalid Unicode" }
  const hasBase = raw.startsWith(baseURL) || parts.join("/").startsWith(baseURL)
  const base = hasBase ? baseURL : raw.startsWith("/") ? "/" : ""
  let start = base.split("/").length - 1
  while (parts[start] === "") start++
  const relative = parts.slice(start)
  const encoded = relative.map(encodeURIComponent).join("/").replace(/%40/g, "@")
  return { path: relative.join("/"), src: base + encoded }
}
