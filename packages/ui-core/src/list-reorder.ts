import { compareItemEquality, defaultItemEquality } from './item-equality'
import type { ItemEqualityComparer } from './item-equality'

export type ListMoveDirection = 'previous' | 'next'

function includes(list: readonly unknown[], item: unknown, comparer: ItemEqualityComparer) {
  return list.some((entry) => compareItemEquality(entry, item, comparer))
}

export function getListMoveByOne<Item>(options: {
  value: readonly Item[]
  moving: readonly unknown[]
  direction: ListMoveDirection
  comparer?: ItemEqualityComparer | undefined
}): Item[] | null {
  const { value, moving, direction } = options
  const comparer = options.comparer ?? defaultItemEquality
  const result = value.slice()
  const isMoving = result.map((item) => includes(moving, item, comparer))
  let changed = false
  const swap = (a: number, b: number) => {
    ;[result[a], result[b]] = [result[b], result[a]]
    ;[isMoving[a], isMoving[b]] = [isMoving[b], isMoving[a]]
    changed = true
  }
  if (direction === 'previous') {
    for (let index = 1; index < result.length; index += 1) {
      if (isMoving[index] && !isMoving[index - 1]) {
        swap(index, index - 1)
      }
    }
  } else {
    for (let index = result.length - 2; index >= 0; index -= 1) {
      if (isMoving[index] && !isMoving[index + 1]) {
        swap(index, index + 1)
      }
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
  const comparer = options.comparer ?? defaultItemEquality
  const index = Math.max(0, Math.min(options.index, value.length))
  const matched = new Set<number>()
  const resolved = moving.map((item) => {
    const sourceIndex = value.findIndex(
      (entry, position) => !matched.has(position) && compareItemEquality(item, entry, comparer),
    )
    if (sourceIndex === -1) return item
    matched.add(sourceIndex)
    return value[sourceIndex]!
  })
  const prefix = value.slice(0, index)
  const before = prefix.filter((_, position) => !matched.has(position))
  const after = value.slice(index).filter((_, position) => !matched.has(prefix.length + position))
  return [...before, ...resolved, ...after]
}

export function getListPosition(
  value: readonly unknown[],
  item: unknown,
  comparer: ItemEqualityComparer = defaultItemEquality,
) {
  return value.findIndex((entry) => compareItemEquality(entry, item, comparer)) + 1
}
