import { stringifyAsLabel } from '@hamur/ui-core/value-label'
import { stringifyLocale } from '@hamur/ui-utils/stringifyLocale'

/**
 * Locale-aware string matching (`Menu.useFilter`, `Combobox.useFilter` upstream). A port of
 * `getFilter` in `tests/ui-upstream/react/src/internals/filter.ts`.
 */

export interface GetFilterParameters extends Intl.CollatorOptions {
  /**
   * The locale to use for string comparison.
   * Defaults to the user's runtime locale.
   */
  locale?: Intl.LocalesArgument | undefined
}

export interface Filter {
  /** Returns whether the item matches the query anywhere. */
  contains: <Item>(item: Item, query: string, itemToString?: (item: Item) => string) => boolean
  /** Returns whether the item starts with the query. */
  startsWith: <Item>(item: Item, query: string, itemToString?: (item: Item) => string) => boolean
  /** Returns whether the item ends with the query. */
  endsWith: <Item>(item: Item, query: string, itemToString?: (item: Item) => string) => boolean
}

export { stringifyAsLabel }

const filterCache = new Map<string, Filter>()

export function getFilter(options: GetFilterParameters = {}): Filter {
  const { locale, ...restOptions } = options
  const collatorOptions: Intl.CollatorOptions = {
    usage: 'search',
    sensitivity: 'base',
    ignorePunctuation: true,
    ...restOptions,
  }

  const keys = Object.keys(collatorOptions)
  keys.sort()
  const optionsKey = JSON.stringify(collatorOptions, keys)
  const cacheKey = `${stringifyLocale(locale)}|${optionsKey}`
  const cachedFilter = filterCache.get(cacheKey)

  if (cachedFilter) {
    return cachedFilter
  }

  const { compare } = new Intl.Collator(locale, collatorOptions)
  const normalize = (text: string) => {
    if (!/\P{ASCII}/u.test(text)) return text
    return text.normalize().replace(/[ßẞ]/g, (letter) => {
      const pair = letter === 'ß' ? 'ss' : 'SS'
      return compare(letter, pair) === 0 ? pair : letter
    })
  }

  let lastQuery = ''
  let normalizedQuery = ''
  const matcher =
    (match: (text: string, query: string) => boolean): Filter['contains'] =>
    (item, query, itemToString) => {
      if (!query) return true
      const text = normalize(stringifyAsLabel(item, itemToString))
      if (query !== lastQuery) {
        normalizedQuery = normalize(query)
        lastQuery = query
      }
      return match(text, normalizedQuery)
    }

  const filter: Filter = {
    contains: matcher((text, query) => {
      for (let i = 0; i <= text.length - query.length; i += 1) {
        if (compare(text.slice(i, i + query.length), query) === 0) return true
      }
      return false
    }),
    startsWith: matcher((text, query) => compare(text.slice(0, query.length), query) === 0),
    endsWith: matcher(
      (text, query) =>
        text.length >= query.length && compare(text.slice(-query.length), query) === 0,
    ),
  }

  filterCache.set(cacheKey, filter)
  return filter
}
