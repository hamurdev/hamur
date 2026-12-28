import type { ImageMeta } from "hamur"
import { belowAlias, compileDomain, matchesDomain } from "../domains.ts"
import type {
  ImageFormat,
  ImageModifiers,
  ImageModifiersOf,
  ImageProvider,
  ImageProviderChoice,
  ImageRuntimeOptions,
  ImageSizes,
  ImageSources,
  HamurImagePreset,
  HamurImageProvider,
} from "../types.ts"
import { type BuiltInContext, hamurWidths, localPath, localSource, REMOTE, RESERVED } from "./source.ts"
import { srcsetCandidate, planSizes, type SizesInput } from "./sizes.ts"
import { DiagnosticError } from "hamur/adapter"
import { HAMUR_E6016 } from "../diagnostics/HAMUR_E6016.ts"
import { HAMUR_E6017 } from "../diagnostics/HAMUR_E6017.ts"
import { HAMUR_E6018 } from "../diagnostics/HAMUR_E6018.ts"
import { HAMUR_E6019 } from "../diagnostics/HAMUR_E6019.ts"
import { HAMUR_E6020 } from "../diagnostics/HAMUR_E6020.ts"

export interface ImageCallOptions {
  provider?: HamurImageProvider
  preset?: HamurImagePreset
}

export type GetSizesOptions = {
  preset?: HamurImagePreset
  sizes?: SizesInput
  width?: number
  height?: number
  densities?: number[]
} & ImageProviderChoice

export interface ImageApi {
  getImage<P extends HamurImageProvider = HamurImageProvider>(
    src: string | ImageMeta,
    modifiers?: ImageModifiersOf<P>,
    options?: ImageCallOptions & { provider?: P },
  ): { url: string }
  getSizes(src: string | ImageMeta, options: GetSizesOptions): ImageSizes
  getMeta(src: string | ImageMeta): ImageMeta | undefined
}

export interface ImageEnvironment {
  options: ImageRuntimeOptions
  sources: ImageSources
  providers: Record<string, ImageProvider>
  /** Default: `console.warn` under `hamur dev`. */
  warn?: (message: string) => void
}

interface Resolved {
  name: string
  provider: ImageProvider
  providerOptions: Record<string, unknown>
  source: string
  /** Omitted when the original source goes straight to the page. */
  normalized?: { src: string; path: string } | { src: string; remote: URL }
  width?: number
  height?: number
  base: ImageModifiers
  sizes?: SizesInput
  densities?: number[]
}

const PLAIN_KEYS = ["width", "height", "fit", "format", "quality"]

const list = (names: string[]): string => (names.length ? names.join(", ") : "none")

const INLINE = /^(?:data|blob):/i

/** `getImage` and `getSizes` as pure functions of the options and the sources. */
export function createImage(env: ImageEnvironment): ImageApi {
  const { options, sources, providers } = env
  const matchers = options.domains.map(compileDomain)
  const aliases = Object.entries(options.alias)
    .map(([key, target]) => ({ key, target, href: new URL(target).href }))
    .sort((a, b) => b.key.length - a.key.length)
  const warned = new Set<string>()
  const warn =
    env.warn ??
    ((message: string) => {
      if ((import.meta as { dev?: boolean }).dev) console.warn(message)
    })
  function warnOnce(key: string, message: string) {
    if (warned.has(key)) return
    warned.add(key)
    warn(message)
  }

  function warnSource(src: string, reason: string, kind = "local") {
    warnOnce(`${kind} ${src}`, `[image] ${kind} image ${JSON.stringify(src)}: ${reason}; served untransformed`)
  }

  const defaultProvider = options.provider === "auto" ? "hamur" : options.provider

  const localWidths = hamurWidths(options.widths)
  function finalWidth(r: Resolved, width: number): number {
    const config = options.providers[r.name]
    const widths = (config ? config.builtIn : r.name) === "hamur" ? localWidths : options.widths
    const rounded = widths.find((allowed) => allowed >= width) ?? widths[widths.length - 1]!
    return Math.min(rounded, r.width ?? Infinity)
  }

  /** A remote `src` that `image.domains` does not allow is its own URL, logged once per host. */
  function unlisted(name: string, source: URL): boolean {
    if (name === "none" || matchers.some((matcher) => matchesDomain(matcher, source))) return false
    const host = source.hostname
    warnOnce(`host ${host}`, `[image] remote image host ${host} is not in image.domains; served untransformed`)
    return true
  }

  function resolve(input: string | ImageMeta, modifiers: ImageModifiers, call: ImageCallOptions): Resolved {
    let preset: ImageRuntimeOptions["presets"][string] | undefined
    if (call.preset !== undefined) {
      preset = Object.hasOwn(options.presets, call.preset) ? options.presets[call.preset] : undefined
      if (!preset)
        throw new DiagnosticError(HAMUR_E6017, { name: call.preset, configured: list(Object.keys(options.presets)) })
    }
    const name = call.provider ?? preset?.provider ?? defaultProvider
    const provider = Object.hasOwn(providers, name) ? providers[name] : undefined
    if (!provider) throw new DiagnosticError(HAMUR_E6018, { name, configured: list(Object.keys(providers)) })
    const config = options.providers[name]
    if (typeof provider.getImage !== "function")
      throw new DiagnosticError(HAMUR_E6019, { name, file: config?.file === undefined ? "" : ` (${config.file})` })
    const base: ImageModifiers = {}
    for (const [key, value] of Object.entries({ ...config?.modifiers, ...preset?.modifiers, ...modifiers }))
      if (value !== undefined) base[key] = value
    const resolved: Resolved = {
      name,
      provider,
      providerOptions: config?.options ?? {},
      source: typeof input === "string" ? input : input.src,
      base,
      ...(preset?.sizes === undefined ? {} : { sizes: preset.sizes }),
      ...(preset?.densities === undefined ? {} : { densities: preset.densities }),
    }
    if (typeof input !== "string") {
      resolved.width = input.width
      resolved.height = input.height
    }
    if (typeof input === "string" && INLINE.test(input)) return resolved
    const animated = typeof input !== "string" && input.animated
    let source = resolved.source
    const alias = typeof input === "string" && aliases.find(({ key }) => input.startsWith(key))
    if (alias) {
      const { key, target } = alias
      const rest = source.slice(key.length)
      source = (target.endsWith("/") && rest.startsWith("/") ? target.slice(0, -1) : target) + rest
    }
    if (alias || REMOTE.test(source)) {
      let remote: URL
      try {
        remote = new URL(source)
      } catch {
        warnSource(resolved.source, "invalid URL", "remote")
        return resolved
      }
      if (alias && !remote.href.startsWith(alias.href))
        throw new DiagnosticError(HAMUR_E6016, { src: JSON.stringify(input) })
      remote.hash = ""
      if (alias && !belowAlias(remote.href, alias.href)) {
        warnSource(resolved.source, "outside alias target")
        return resolved
      }
      resolved.source = source
      if (!animated && (alias || !unlisted(name, remote))) resolved.normalized = { src: remote.href, remote }
      return resolved
    }
    if (animated) return resolved
    const local = localSource(resolved.source, options.baseURL)
    if (local.reason !== undefined) {
      warnSource(resolved.source, local.reason)
      return resolved
    }
    if (
      (config ? config.builtIn : name) === "hamur" &&
      RESERVED.test(local.path) &&
      !RESERVED.test(localPath(resolved.source, options.baseURL))
    ) {
      warnSource(resolved.source, "reserved path after decoding")
      return resolved
    }
    const path = `/${local.path}`
    const kept = options.blobUntransformed
    if (kept?.providers.includes(name) && kept.prefixes.some((prefix) => path.startsWith(prefix))) return resolved
    if (typeof input === "string") {
      const entry = sources[path]
      if (entry) {
        resolved.width = entry[0]
        resolved.height = entry[1]
        if (entry[4]) return resolved
      }
    }
    resolved.normalized = local
    return resolved
  }

  function prepare(r: Resolved, modifiers: ImageModifiers): ImageModifiers {
    const m: ImageModifiers = {}
    for (const [key, value] of Object.entries(modifiers)) if (value !== undefined) m[key] = value
    if (m.width !== undefined) {
      const requested = m.width
      m.width = finalWidth(r, requested)
      if (m.height !== undefined) m.height = Math.round((m.height * m.width) / requested)
    }
    if (m.fit === undefined) delete m.height
    else if (!r.provider.fits.includes(m.fit)) {
      if (r.name !== "none") {
        warnOnce(
          `${r.name} ${m.fit} ${r.source}`,
          `[image] provider "${r.name}" has no fit "${m.fit}"; resized by width only (set CSS object-fit: ${m.fit} on the image)`,
        )
      }
      delete m.fit
      delete m.height
    }
    for (const key of Object.keys(m)) {
      if (PLAIN_KEYS.includes(key)) continue
      const value = m[key]
      if (value === undefined || value === false) delete m[key]
      else if (!r.provider.modifiers.includes(key)) throw new DiagnosticError(HAMUR_E6020, { name: r.name, key })
    }
    const candidates: ImageFormat[] =
      m.format === undefined ? (r.provider.negotiates ? [] : options.format) : [m.format, ...options.format]
    const format = candidates.find((candidate) => r.provider.formats.includes(candidate))
    if (format === undefined) delete m.format
    else m.format = format
    const quality = m.quality ?? options.quality
    if (quality === undefined) delete m.quality
    else m.quality = quality
    return m
  }

  function urlFor(r: Resolved, modifiers: ImageModifiers): string {
    if (!r.normalized) return r.source
    const { src } = r.normalized
    const context: BuiltInContext = {
      modifiers: prepare(r, modifiers),
      options: r.providerOptions,
      baseURL: options.baseURL,
    }
    if (!options.providers[r.name]?.file) {
      if ("remote" in r.normalized) context.remote = r.normalized.remote
      else context.path = r.normalized.path
    }
    const url = r.provider.getImage(src, context)
    return url === src ? r.source : url
  }

  function getImage(
    src: string | ImageMeta,
    modifiers: ImageModifiers = {},
    call: ImageCallOptions = {},
  ): { url: string } {
    const r = resolve(src, modifiers, call)
    return { url: urlFor(r, r.base) }
  }

  function getSizes(src: string | ImageMeta, o: GetSizesOptions): ImageSizes {
    const r = resolve(src, o.modifiers ?? {}, o)
    const baseWidth = o.width ?? r.base.width
    const baseHeight = o.height ?? r.base.height
    const ratio = baseWidth !== undefined && baseHeight !== undefined ? baseHeight / baseWidth : undefined
    const make = (width: number): string =>
      urlFor(r, { ...r.base, width, ...(ratio === undefined ? {} : { height: Math.round(width * ratio) }) })

    let width = o.width
    let height = o.height
    if (r.width !== undefined && r.height !== undefined) {
      if (width === undefined && height === undefined) {
        width = r.width
        height = r.height
      } else if (height === undefined) height = Math.round((width! * r.height) / r.width)
      else if (width === undefined) width = Math.round((height * r.width) / r.height)
    }
    const dims: ImageSizes = {
      src: "",
      ...(width === undefined ? {} : { width }),
      ...(height === undefined ? {} : { height }),
    }

    const densities = [...new Set(o.densities ?? r.densities ?? options.densities)].sort((a, b) => a - b)
    const sizes = o.sizes ?? r.sizes
    if (sizes !== undefined) {
      const plan = planSizes(sizes, options.screens)
      const finals = [
        ...new Set(plan.slots.flatMap((slot) => densities.map((density) => finalWidth(r, slot * density)))),
      ].sort((a, b) => a - b)
      const urls = finals.map(make)
      if (urls[0] === r.source) return { ...dims, src: r.source }
      return {
        ...dims,
        src: urls[urls.length - 1]!,
        srcset: finals.map((w, i) => srcsetCandidate(urls[i]!, `${w}w`)).join(", "),
        sizes: plan.attribute,
      }
    }
    if (o.width !== undefined) {
      const src = make(finalWidth(r, o.width))
      if (src === r.source) return { ...dims, src }
      const seen = new Set<number>()
      const candidates: string[] = []
      for (const density of densities) {
        const final = finalWidth(r, o.width * density)
        if (seen.has(final)) continue
        seen.add(final)
        candidates.push(srcsetCandidate(make(final), `${density}x`))
      }
      return { ...dims, src, srcset: candidates.join(", ") }
    }
    return { ...dims, src: urlFor(r, r.base) }
  }

  function getMeta(src: string | ImageMeta): ImageMeta | undefined {
    if (typeof src !== "string") return src
    if (INLINE.test(src) || REMOTE.test(src)) return undefined
    const local = localSource(src, options.baseURL)
    if (local.reason !== undefined) return undefined
    const entry = sources[`/${local.path}`]
    if (!entry) return undefined
    return {
      src,
      width: entry[0],
      height: entry[1],
      format: entry[2] as ImageMeta["format"],
      ...(entry[4] ? { animated: true as const } : {}),
    }
  }

  return { getImage, getSizes, getMeta }
}
