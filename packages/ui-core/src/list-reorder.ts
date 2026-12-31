import { compareItemEquality, defaultItemEquality } from './item-equality'
import type { ItemEqualityComparer } from './item-equality'

export type ListMoveDirection = 'previous' | 'next'

// Reserve exact references first so a stale request cannot consume a later exact match.
function matchItems(
  value: readonly unknown[],
  moving: readonly unknown[],
  comparer = defaultItemEquality,
) {
  const matched: boolean[] = []
  function take(item: unknown, equals: ItemEqualityComparer) {
    const index = value.findIndex(
      (entry, i) => !matched[i] && compareItemEquality(item, entry, equals),
    )
    if (index >= 0) matched[index] = true
    return index
  }
  const positions = moving.map((item) => take(item, defaultItemEquality))
  if (comparer !== defaultItemEquality) {
    positions.forEach((index, i) => {
      if (index < 0) positions[i] = take(moving[i], comparer)
    })
  }
  return { matched, positions }
}

export function getListMoveByOne<Item>(options: {
  value: readonly Item[]
  moving: readonly unknown[]
  direction: ListMoveDirection
  comparer?: ItemEqualityComparer | undefined
}): Item[] | null {
  const { value, moving, direction } = options
  const { matched } = matchItems(value, moving, options.comparer)
  const result = value.slice()
  const step = direction === 'previous' ? 1 : -1
  let changed = false
  for (let i = step === 1 ? 1 : result.length - 2; i >= 0 && i < result.length; i += step) {
    const target = i - step
    if (matched[i] && !matched[target]) {
      ;[result[i], result[target]] = [result[target], result[i]]
      matched[i] = false
      matched[target] = true
      changed = true
    }
  }
  return changed ? result : null
}

export function getListMoveToIndex<Item>(options: {
  value: readonly Item[]
  moving: readonly Item[]
  index: number
  comparer?: ItemEqualityComparer | undefined
}): Item[] {
  const { value, moving } = options
  const { matched, positions } = matchItems(value, moving, options.comparer)
  const resolved = moving.map((item, i) => (positions[i] < 0 ? item : value[positions[i]]!))
  const index = Math.trunc(options.index) || 0
  const before: Item[] = []
  const after: Item[] = []
  value.forEach((item, i) => {
    if (!matched[i]) (i < index ? before : after).push(item)
  })
  return [...before, ...resolved, ...after]
}

export function getListPosition(
  value: readonly unknown[],
  item: unknown,
  comparer: ItemEqualityComparer = defaultItemEquality,
) {
  const exact = value.findIndex((entry) => Object.is(entry, item))
  return (
    (exact < 0 ? value.findIndex((entry) => compareItemEquality(entry, item, comparer)) : exact) + 1
  )
}
