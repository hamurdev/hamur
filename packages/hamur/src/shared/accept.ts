export interface AcceptEntry {
  range: string
  q: number
}

/** A quoted parameter can contain either separator and escaped quotes. */
function* parts(text: string, separator: string) {
  let start = 0
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (quoted && char === "\\") i++
    else if (char === '"') quoted = !quoted
    else if (!quoted && char === separator) {
      yield text.slice(start, i).trim()
      start = i + 1
    }
  }
  yield text.slice(start).trim()
}

const isWeight = (param: string) => /^q(?:[ \t]*=|$)/i.test(param)

function quality(weight: string): number {
  const value = /^q[ \t]*=[ \t]*(0+(?:\.\d*)?|\.\d+|0*1(?:\.0*)?)$/i.exec(weight)?.[1]
  if (value === undefined) return 0
  // A positive decimal below floating-point range still permits the representation.
  return Number(value) || (/[1-9]/.test(value) ? Number.MIN_VALUE : 0)
}

/** A missing weight is one and a malformed weight is zero. */
export function parseAcceptHeader(header: string | null, weightOrder: "first" | "last" = "first"): AcceptEntry[] {
  const entries: AcceptEntry[] = []
  for (const item of parts(header ?? "", ",")) {
    const [range, ...params] = parts(item, ";")
    if (!range) continue
    const weight = weightOrder === "last" ? params.findLast(isWeight) : params.find(isWeight)
    entries.push({ range: range.toLowerCase(), q: weight === undefined ? 1 : quality(weight) })
  }
  return entries
}

export function mediaMatch(entries: AcceptEntry[], type: string) {
  const [major] = type.split("/")
  let best = { q: 0, specificity: -1 }
  for (const { range, q } of entries) {
    const specificity = range === type ? 2 : range === `${major}/*` ? 1 : range === "*/*" ? 0 : -1
    if (specificity > best.specificity) best = { q, specificity }
  }
  return best
}

/** RFC 9110 §12.5.3: the quality of each coding the header lists; a coding it does not list has `*`'s quality, else 0. */
export function acceptedCodings(header: string | null): { quality(coding: string): number } {
  const listed = new Map(parseAcceptHeader(header, "last").map(({ range, q }) => [range, q]))
  return { quality: (coding) => listed.get(coding) ?? listed.get("*") ?? 0 }
}
