import { describe, expect, it } from 'vitest'
import { getListMoveByOne, getListMoveToIndex, getListPosition } from '../src/list-reorder'

const byId = (a: { id: number }, b: { id: number }) => a.id === b.id

describe('getListMoveByOne', () => {
  it('moves one item one place each way', () => {
    expect(
      getListMoveByOne({ value: ['a', 'b', 'c'], moving: ['b'], direction: 'previous' }),
    ).toEqual(['b', 'a', 'c'])
    expect(getListMoveByOne({ value: ['a', 'b', 'c'], moving: ['b'], direction: 'next' })).toEqual([
      'a',
      'c',
      'b',
    ])
  })

  it('moves a block as one', () => {
    expect(
      getListMoveByOne({ value: ['x', 'a', 'b', 'y'], moving: ['a', 'b'], direction: 'previous' }),
    ).toEqual(['a', 'b', 'x', 'y'])
    expect(
      getListMoveByOne({ value: ['x', 'a', 'b', 'y'], moving: ['a', 'b'], direction: 'next' }),
    ).toEqual(['x', 'y', 'a', 'b'])
  })

  it('keeps the gap between non-adjacent items', () => {
    expect(
      getListMoveByOne({ value: ['x', 'a', 'y', 'b'], moving: ['a', 'b'], direction: 'previous' }),
    ).toEqual(['a', 'x', 'b', 'y'])
  })

  it('leaves an item at the edge in place and moves the others', () => {
    expect(
      getListMoveByOne({ value: ['a', 'x', 'b'], moving: ['a', 'b'], direction: 'previous' }),
    ).toEqual(['a', 'b', 'x'])
  })

  it('returns null when nothing moves', () => {
    expect(
      getListMoveByOne({ value: ['a', 'b', 'c'], moving: ['a'], direction: 'previous' }),
    ).toBeNull()
    expect(
      getListMoveByOne({ value: ['a', 'b'], moving: ['a', 'b'], direction: 'next' }),
    ).toBeNull()
    expect(getListMoveByOne({ value: ['a', 'b'], moving: [], direction: 'next' })).toBeNull()
  })

  it('compares with the given comparer', () => {
    const value = [{ id: 1 }, { id: 2 }]
    expect(
      getListMoveByOne({ value, moving: [{ id: 2 }], direction: 'previous', comparer: byId }),
    ).toEqual([{ id: 2 }, { id: 1 }])
  })
})

describe('getListMoveToIndex', () => {
  it('moves items of the list before the item at the index', () => {
    expect(getListMoveToIndex({ value: ['a', 'b', 'c', 'd'], moving: ['a'], index: 3 })).toEqual([
      'b',
      'c',
      'a',
      'd',
    ])
    expect(getListMoveToIndex({ value: ['a', 'b', 'c'], moving: ['c'], index: 0 })).toEqual([
      'c',
      'a',
      'b',
    ])
  })

  it('preserves current objects when moving comparer matches alongside external items', () => {
    const current = { id: 1, label: 'Updated' }
    const other = { id: 2, label: 'Other' }
    const stale = { id: 1, label: 'Old' }
    const external = { id: 3, label: 'New' }
    const result = getListMoveToIndex({
      value: [current, other],
      moving: [stale, external],
      index: 2,
      comparer: byId,
    })
    expect(result).toEqual([other, current, external])
    expect(result[1]).toBe(current)
    expect(result[1]?.label).toBe('Updated')
    expect(result[2]).toBe(external)
  })

  it('moves one occurrence per requested item without losing duplicates', () => {
    const value = ['a', 'b', 'a', 'c']
    const result = getListMoveToIndex({ value, moving: ['a'], index: 4 })
    expect(result).toHaveLength(value.length)
    expect(result).toEqual(['b', 'a', 'c', 'a'])
    expect(getListMoveToIndex({ value, moving: ['a', 'a'], index: 4 })).toEqual([
      'b',
      'c',
      'a',
      'a',
    ])
  })

  it('matches distinct source objects with equal keys one-to-one', () => {
    const first = { id: 1, label: 'First' }
    const second = { id: 1, label: 'Second' }
    const other = { id: 2, label: 'Other' }
    const value = [first, other, second]
    const stale = { id: 1, label: 'Old' }
    const single = getListMoveToIndex({ value, moving: [stale], index: 3, comparer: byId })
    expect(single).toHaveLength(value.length)
    expect(single[0]).toBe(other)
    expect(single[1]).toBe(second)
    expect(single[2]).toBe(first)
    const both = getListMoveToIndex({ value, moving: [stale, stale], index: 1, comparer: byId })
    expect(both).toHaveLength(value.length)
    expect(both[0]).toBe(first)
    expect(both[1]).toBe(second)
    expect(both[2]).toBe(other)
  })

  it('inserts items that are not in the list, in their given order', () => {
    expect(getListMoveToIndex({ value: ['a', 'b'], moving: ['y', 'x'], index: 1 })).toEqual([
      'a',
      'y',
      'x',
      'b',
    ])
  })

  it('clamps the index to the ends', () => {
    expect(getListMoveToIndex({ value: ['a', 'b'], moving: ['x'], index: 9 })).toEqual([
      'a',
      'b',
      'x',
    ])
    expect(getListMoveToIndex({ value: ['a', 'b'], moving: ['x'], index: -2 })).toEqual([
      'x',
      'a',
      'b',
    ])
  })
})

describe('getListPosition', () => {
  it('is 1-based, 0 when absent', () => {
    expect(getListPosition(['a', 'b'], 'b')).toBe(2)
    expect(getListPosition(['a', 'b'], 'z')).toBe(0)
    expect(getListPosition([{ id: 1 }], { id: 1 }, byId)).toBe(1)
  })
})
