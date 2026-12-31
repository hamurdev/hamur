const opaque = (tag: string) => tag.replace(/^W\//, "")

/** A comma separates validators only outside the quoted opaque tag. */
export function* entityTags(header: string) {
  for (const match of header.matchAll(/(?:^|,)[ \t]*((?:W\/)?"[^"]*")[ \t]*(?=,|$)/g)) yield match[1]!
}

export function matchesETag(ifNoneMatch: string | null, etag: string): boolean {
  if (!ifNoneMatch) return false
  if (ifNoneMatch === etag || ifNoneMatch.trim() === "*") return true
  const expected = opaque(etag)
  for (const tag of entityTags(ifNoneMatch)) if (opaque(tag) === expected) return true
  return false
}

/** Normalize the two obsolete HTTP dates before checking the calendar date and weekday (RFC 9110 §5.6.7). */
function httpDate(value: string): number {
  if (value[3] !== ",") {
    const old =
      /^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), (\d\d)-(\w{3})-(\d\d) (\d\d:\d\d:\d\d) GMT$/.exec(
        value,
      )
    if (old) {
      const cutoff = new Date()
      cutoff.setUTCFullYear(cutoff.getUTCFullYear() + 50)
      let year = Math.floor(cutoff.getUTCFullYear() / 100) * 100 + Number(old[4])
      const candidate = new Date(`${value.slice(0, 3)}, ${old[2]} ${old[3]} ${year} ${old[5]} GMT`)
      if (!Number.isNaN(candidate.getTime()) && candidate > cutoff) year -= 100
      value = `${value.slice(0, 3)}, ${old[2]} ${old[3]} ${year} ${old[5]} GMT`
    } else {
      const ascii = /^(\w{3}) (\w{3}) ((?: [1-9]|0[1-9]|[12]\d|3[01])) (\d\d:\d\d:\d\d) (\d{4})$/.exec(value)
      if (!ascii) return NaN
      value = `${ascii[1]}, ${ascii[3]!.replace(" ", "0")} ${ascii[2]} ${ascii[5]} ${ascii[4]} GMT`
    }
  }
  const time = new Date(value)
  return time.toUTCString() === value ? time.getTime() : NaN
}

/** RFC 9110 §13.2.2: an existing file must pass If-Match (strong comparison) or, in its absence, If-Unmodified-Since. */
export function filePreconditionFailed(request: Headers, answer: Headers, file: { mtimeMs: number }): boolean {
  const match = request.get("if-match")
  if (match !== null) {
    if (match.trim() === "*") return false
    const etag = answer.get("etag")
    if (!etag?.startsWith('"')) return true
    for (const tag of entityTags(match)) if (tag === etag) return false
    return true
  }
  const since = request.get("if-unmodified-since")
  return since !== null && Math.floor(file.mtimeMs / 1000) * 1000 > httpDate(since)
}

/** RFC 9110 §13.1.2–3: If-None-Match takes precedence, and * matches any existing representation. */
export function validatorsMatch(request: Pick<Headers, "get">, answer: Headers): boolean {
  const tags = request.get("if-none-match")
  if (tags !== null) {
    const etag = answer.get("etag")
    return etag === null ? tags.trim() === "*" : matchesETag(tags, etag)
  }
  const since = request.get("if-modified-since")
  if (since === null) return false
  const modified = answer.get("last-modified")
  return modified !== null && httpDate(modified) <= httpDate(since)
}
