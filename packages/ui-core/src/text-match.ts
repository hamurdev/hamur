/**
 * Matching a query in a text: case and accents folded, the offsets those of the text as given.
 * Nothing here reads the DOM.
 */

/** Between two blocks of a walked text. No query matches across it, and no document holds it. */
export const TEXT_BREAK = '\u0000'

export interface TextMatchOptions {
  /** Whether upper and lower case differ. */
  caseSensitive?: boolean | undefined
  /** Whether `é` and `e` differ. */
  accentSensitive?: boolean | undefined
  /** Whether a match starts and ends at a word's edge. */
  wholeWord?: boolean | undefined
  /** The language whose lower case and words are used; none by default. */
  locale?: string | undefined
  /** The most matches returned. */
  limit?: number | undefined
}

/** Where a match starts and ends in the text. */
export type TextMatch = readonly [start: number, end: number]

interface Folded {
  text: string
  /**
   * For each unit of `text`, where its character starts, `-1` inside a character's units. Without
   * them each unit is a character in its place.
   */
  starts?: number[]
  /** For each unit of `text`, where its character ends, `-1` before a character's last unit. */
  ends?: number[]
}

const MARK = /\p{M}/u
// JavaScript counts U+FEFF as whitespace, but folding removes it as a word joiner.
const WHITESPACE = /[^\S\ufeff]/
// Accents of the alphabets that are read without them. The vowel signs of Indic scripts and the
// voicing marks of kana are marks too, but another letter without them.
const ACCENTS =
  /(?![\u20e3\u3099\u309a])(?=\p{M})[\p{Script=Inherited}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Cyrillic}]/gu
// Not seen: the soft hyphen, zero width spaces and joins of words, and variation selectors.
const INVISIBLE = /[\u00ad\u200b\u2060\ufeff\p{Variation_Selector}]/gu

// What folding may change the length of: all but ASCII, and a run of whitespace.
const RESIZED = /[^\x21-\x7e\s]|\ufeff|\s\s/
/** How much folded text is kept for the next query, in characters. */
const KEPT_LENGTH = 500_000

/** Folds texts, and keeps the ones that take long. */
function createFold(options: TextMatchOptions, locale: string | undefined) {
  const { caseSensitive, accentSensitive } = options
  const lower = (text: string) => (locale ? text.toLocaleLowerCase(locale) : text.toLowerCase())
  const known = new Map<string, string>()
  const kept = new Map<string, Folded>()
  let keptLength = 0
  const foldCharacter = (character: string) => {
    let folded = known.get(character)
    if (folded === undefined) {
      // Lower case first: Turkish dotted capital I is a single letter only while composed.
      folded = character.normalize()
      if (!caseSensitive) folded = lower(folded).replace(/ς/g, 'σ')
      folded = folded.normalize('NFD').replace(INVISIBLE, '')
      if (!accentSensitive) folded = folded.replace(ACCENTS, '')
      known.set(character, folded)
    }
    return folded
  }
  const foldCharacters = (text: string): Folded => {
    const parts: string[] = []
    const starts: number[] = []
    const ends: number[] = []
    let at = 0
    while (at < text.length) {
      let end = at + (text.codePointAt(at)! > 0xffff ? 2 : 1)
      let folded: string
      if (WHITESPACE.test(text[at])) {
        while (end < text.length && WHITESPACE.test(text[end])) end += 1
        folded = ' '
      } else {
        while (end < text.length && text.charCodeAt(end) >= 0x300) {
          const next = String.fromCodePoint(text.codePointAt(end)!)
          if (!MARK.test(next)) break
          end += next.length
        }
        folded = foldCharacter(text.slice(at, end))
      }
      if (folded === ' ' && parts[parts.length - 1] === ' ') {
        ends[ends.length - 1] = end
        folded = ''
      }
      for (let unit = 0; unit < folded.length; unit += 1) {
        starts.push(unit === 0 ? at : -1)
        ends.push(unit === folded.length - 1 ? end : -1)
      }
      if (folded) parts.push(folded)
      at = end
    }
    return { text: parts.join(''), starts, ends }
  }
  return (text: string): Folded => {
    if (!RESIZED.test(text)) {
      return { text: (caseSensitive ? text : lower(text)).replace(/\s/g, ' ') }
    }
    let folded = kept.get(text)
    if (!folded) {
      keptLength += text.length
      if (keptLength > KEPT_LENGTH) {
        kept.clear()
        keptLength = text.length
      }
      folded = foldCharacters(text)
      kept.set(text, folded)
    }
    return folded
  }
}

/** Tells where the segments of a text start and end, with one segmenter for every text. */
function createBoundaries(granularity: 'grapheme' | 'word', locale?: string) {
  const segmenter = globalThis.Intl?.Segmenter
    ? new Intl.Segmenter(locale, { granularity })
    : undefined
  return (text: string): ((at: number) => boolean) => {
    let flags: Set<number> | undefined
    let segments: Intl.Segments | undefined
    return (at) => {
      if (at <= 0 || at >= text.length) return true
      if (
        granularity === 'grapheme' &&
        text.charCodeAt(at) < 0x300 &&
        text.charCodeAt(at - 1) < 0x300
      ) {
        return true
      }
      if (segmenter) {
        segments ??= segmenter.segment(text)
        return segments.containing(at)?.index === at
      }
      // Read up to two units on each side so supplementary letters stay whole.
      const next = text.slice(at, at + 2)
      if (granularity === 'word') {
        const word = /^[\p{L}\p{N}\p{M}_]/u
        const before = [...text.substring(at - 2, at)].pop()!
        return !word.test(before) || !word.test(next)
      }
      if (
        /^[\p{M}\p{Gr_Ext}\p{EMod}\u200d\udc00-\udfff]/u.test(next) ||
        text[at - 1] === '\u200d'
      ) {
        return false
      }
      // A modern Hangul vowel or final consonant can compose with up to two preceding jamo.
      if (/^[\u1161-\u11c2]/.test(next)) {
        const before = text.substring(at - 2, at).normalize()
        return (before + text[at]).normalize().length > before.length
      }
      if (!/\p{RI}/u.test(next)) return true
      // Only a boundary inside a pair would split a flag.
      flags ??= new Set(Array.from(text.matchAll(/\p{RI}{2}/gu), (m) => m.index + 2))
      return !flags.has(at)
    }
  }
}

export type TextFinder = (text: string, limit?: number) => TextMatch[]

/**
 * Makes finders of queries that share what matching costs: a finder for each query typed, and one
 * finder for the many rows of a list. `findTextMatches` says what they find.
 */
export function createTextMatcher(
  options: Omit<TextMatchOptions, 'limit'> = {},
): (query: string) => TextFinder {
  // Validate once so casing and segmentation fall back together for an invalid locale.
  let locale = options.locale || undefined
  try {
    if (locale) 'I'.toLocaleLowerCase(locale)
  } catch {
    locale = undefined
  }
  const fold = createFold(options, locale)
  const graphemesOf = createBoundaries('grapheme', locale)
  const wordsOf = options.wholeWord ? createBoundaries('word', locale) : undefined

  const findInBlock = (
    block: string,
    offset: number,
    wanted: string,
    limit: number,
    matches: TextMatch[],
  ) => {
    const { text, starts, ends } = fold(block)
    let from = text.indexOf(wanted)
    if (from === -1) return
    const isGrapheme = graphemesOf(block)
    const isWord = wordsOf?.(block)
    while (from !== -1 && matches.length < limit) {
      const last = from + wanted.length - 1
      const start = starts?.[from] ?? from
      const end = ends?.[last] ?? last + 1
      const found =
        start !== -1 &&
        end !== -1 &&
        isGrapheme(start) &&
        isGrapheme(end) &&
        (!isWord || (isWord(start) && isWord(end)))
      if (found) matches.push([offset + start, offset + end])
      from = text.indexOf(wanted, from + (found ? wanted.length : 1))
    }
  }

  return (query) => {
    const wanted = fold(query).text
    return (text, limit = Infinity) => {
      const matches: TextMatch[] = []
      if (wanted === '') return matches
      let at = 0
      while (at <= text.length && matches.length < limit) {
        const next = text.indexOf(TEXT_BREAK, at)
        const end = next === -1 ? text.length : next
        findInBlock(text.slice(at, end), at, wanted, limit, matches)
        at = end + 1
      }
      return matches
    }
  }
}

/**
 * Where `query` is in `text`, in order and without overlaps: "aa" is twice in "aaaa". A run of
 * whitespace equals one space, and a match never ends inside a character the reader sees as one.
 */
export const findTextMatches = (
  text: string,
  query: string,
  { limit, ...options }: TextMatchOptions = {},
): TextMatch[] => createTextMatcher(options)(query)(text, limit)

/**
 * The text around a match, up to `length` characters on each side and no further than its block,
 * cut between words where there are any.
 */
export function getTextMatchContext(text: string, [start, end]: TextMatch, length = 30) {
  const isBoundary = createBoundaries('grapheme')(text)
  let from = start === 0 ? 0 : text.lastIndexOf(TEXT_BREAK, start - 1) + 1
  const nextBreak = text.indexOf(TEXT_BREAK, end)
  let to = nextBreak === -1 ? text.length : nextBreak
  if (start - from > length) {
    const cut = start - length
    const space = text.slice(cut - 1, start).search(WHITESPACE)
    from = space === -1 ? cut : cut + space
    while (from < start && !isBoundary(from)) from += 1
  }
  if (to - end > length) {
    const space = text.slice(end, end + length + 1).search(/[^\S\ufeff][\S\ufeff]*$/)
    to = end + (space === -1 ? length : space)
    while (to > end && !isBoundary(to)) to -= 1
  }
  return text
    .slice(from, to)
    .replace(/\ufeff/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}
