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

  const cacheKey = `${stringifyLocale(locale)}|${JSON.stringify(collatorOptions)}`
  const cachedFilter = filterCache.get(cacheKey)

  if (cachedFilter) {
    return cachedFilter
  }

  const collator = new Intl.Collator(locale, collatorOptions)

  const expandSharpS = collator.compare('ß', 'ss') === 0
  const normalize = (text: string) => {
    if (!/\P{ASCII}/u.test(text)) return text
    const value = text.normalize()
    return expandSharpS ? value.replace(/[ßẞ]/g, 'ss') : value
  }

  let lastQuery = ''
  let normalizedQuery = ''
  const normalizeQuery = (query: string) => {
    if (query !== lastQuery) {
      normalizedQuery = normalize(query)
      lastQuery = query
    }
    return normalizedQuery
  }

  const filter: Filter = {
    contains<Item>(item: Item, query: string, itemToString?: (item: Item) => string) {
      if (!query) {
        return true
      }

      const itemString = normalize(stringifyAsLabel(item, itemToString))
      query = normalizeQuery(query)

      for (let i = 0; i <= itemString.length - query.length; i += 1) {
        if (collator.compare(itemString.slice(i, i + query.length), query) === 0) {
          return true
        }
      }

      return false
    },
    startsWith<Item>(item: Item, query: string, itemToString?: (item: Item) => string) {
      if (!query) {
        return true
      }

      const itemString = normalize(stringifyAsLabel(item, itemToString))
      query = normalizeQuery(query)

      return collator.compare(itemString.slice(0, query.length), query) === 0
    },
    endsWith<Item>(item: Item, query: string, itemToString?: (item: Item) => string) {
      if (!query) {
        return true
      }

      const itemString = normalize(stringifyAsLabel(item, itemToString))
      query = normalizeQuery(query)
      const queryLength = query.length

      return (
        itemString.length >= queryLength &&
        collator.compare(itemString.slice(itemString.length - queryLength), query) === 0
      )
    },
  }

  filterCache.set(cacheKey, filter)
  return filter
}
