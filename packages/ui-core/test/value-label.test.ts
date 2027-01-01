import { describe, expect, it } from 'vitest'
import {
  compareItemEquality,
  defaultItemEquality,
  findSelectionIndex,
  isSelectedValueDirty,
  removeItem,
  resolveSelectedIndex,
  selectedValueIncludes,
} from '../src/item-equality'
import {
  flattenLeafItems,
  hasNullItemLabel,
  isGroupedItems,
  resolveSelectedLabel,
  resolveSelectedLabels,
  stringifyAsLabel,
  stringifyAsValue,
} from '../src/value-label'

const always = () => true
const byId = (a: { id: number }, b: { id: number }) => a.id === b.id

describe('value label', () => {
  it('stringifies a label by the function, the label, the value, then the item', () => {
    expect(stringifyAsLabel({ id: 1 }, (item) => `#${item.id}`)).toBe('#1')
    expect(stringifyAsLabel({ label: 'A', value: 'a' })).toBe('A')
    expect(stringifyAsLabel({ label: null, value: 'a' })).toBe('a')
    expect(stringifyAsLabel('plain')).toBe('plain')
    expect(stringifyAsLabel(null)).toBe('')
    expect(stringifyAsLabel(3)).toBe('3')
    // The function is not called for a null item.
    expect(stringifyAsLabel(null, () => 'called')).toBe('')
  })

  it('stringifies a value by the function, a { value, label } object, then the item', () => {
    expect(stringifyAsValue({ id: 1 }, (item) => `#${item.id}`)).toBe('#1')
    expect(stringifyAsValue({ value: 'a', label: 'A' })).toBe('a')
    // An object that only has a value is serialized whole.
    expect(stringifyAsValue({ value: 'a' })).toBe('{"value":"a"}')
    expect(stringifyAsValue(undefined)).toBe('')
  })

  it('tells grouped items from items with an unrelated items field', () => {
    expect(isGroupedItems([{ items: [1] }])).toBe(true)
    expect(isGroupedItems([{ value: 1, items: 'no' }])).toBe(false)
    expect(isGroupedItems(undefined)).toBe(false)
    expect(flattenLeafItems([{ items: [1, 2] }, { items: [3] }])).toEqual([1, 2, 3])
    expect(flattenLeafItems([1, 2])).toEqual([1, 2])
  })

  it.each([
    { name: 'a record with a null key', items: { null: 'None' }, expected: true },
    { name: 'a record without it', items: { a: 'A' }, expected: false },
    { name: 'a labeled null item', items: [{ value: null, label: 'None' }], expected: true },
    { name: 'a null item without a label', items: [{ value: null, label: null }], expected: false },
    {
      name: 'a labeled null item in a group',
      items: [{ items: [{ value: null, label: 'None' }] }],
      expected: true,
    },
    { name: 'no items', items: undefined, expected: false },
  ])('detects a null item label in $name', ({ items, expected }) => {
    expect(hasNullItemLabel(items as never)).toBe(expected)
  })

  it('requires an own, non-nullish record label for a null selection', () => {
    for (const items of [{ null: null }, { null: undefined }, Object.create({ null: 'None' })]) {
      expect(hasNullItemLabel(items)).toBe(false)
      expect(resolveSelectedLabel(null, items)).toBe('')
    }

    for (const label of ['', 0, false, 'None']) {
      const items = { null: label }
      expect(hasNullItemLabel(items)).toBe(true)
      expect(resolveSelectedLabel(null, items)).toBe(label)
    }
  })

  it('distinguishes undefined from null in flat and grouped label detection', () => {
    const unset = { value: undefined, label: 'Unset' }
    const unlabeled = { value: null, label: null }
    const none = { value: null, label: 'None' }

    for (const items of [
      [unset],
      [unset, unlabeled],
      [{ items: [unset] }],
      [{ items: [unset, unlabeled] }],
    ]) {
      expect(hasNullItemLabel(items)).toBe(false)
      expect(resolveSelectedLabel(null, items)).toBe('')
    }

    for (const items of [
      [unset, none],
      [{ items: [unset] }, { items: [none] }],
    ]) {
      expect(hasNullItemLabel(items)).toBe(true)
      expect(resolveSelectedLabel(null, items)).toBe('None')
    }
  })

  it('prefers the selected object itself to its wrapped value', () => {
    const object = { id: 1 }
    const wrapper = { value: object }
    const own = { label: 'Own' }
    const items = [
      { value: object, label: 'Object' },
      { value: wrapper, label: 'Wrapper' },
      { value: own, label: 'Mapped' },
    ]
    expect(resolveSelectedLabel(object, items)).toBe('Object')
    expect(resolveSelectedLabel(wrapper, [{ items }])).toBe('Wrapper')
    expect(resolveSelectedLabel({ value: object }, items)).toBe('Object')
    expect(resolveSelectedLabel(own, items)).toBe('Own')
    expect(resolveSelectedLabel(own, items, () => 'Custom')).toBe('Custom')
  })

  it('matches NaN and distinguishes signed zeros for direct and wrapped values', () => {
    const items = [
      { value: 0, label: 'Zero' },
      { value: -0, label: 'Negative zero' },
      { value: NaN, label: 'Unknown' },
    ]
    const labels = ['Unknown', 'Negative zero', 'Zero']
    expect(resolveSelectedLabels([NaN, -0, 0], items)).toEqual(labels)
    const wrapped = [{ value: NaN }, { value: -0 }, { value: 0 }]
    expect(resolveSelectedLabels(wrapped, [{ items }])).toEqual(labels)
  })

  it('skips nullish entries and unlabeled duplicates when finding a null label', () => {
    const empty = { value: null, label: null }
    const labeled = { value: null, label: false }
    for (const items of [
      [empty, labeled],
      [{ items: [null, empty] }, { items: [undefined, labeled] }],
    ]) {
      expect(hasNullItemLabel(items)).toBe(true)
      expect(resolveSelectedLabel(null, items)).toBe(false)
    }
  })

  it('resolves the label of the selected value', () => {
    const items = [
      { value: 'a', label: 'Alpha' },
      { value: 'b', label: null },
    ]
    expect(resolveSelectedLabel('a', items)).toBe('Alpha')
    // A null label falls back to the string of the value.
    expect(resolveSelectedLabel('b', items)).toBe('b')
    expect(resolveSelectedLabel('a', { a: 'Record alpha' })).toBe('Record alpha')
    // The record lookup must not read the prototype.
    expect(resolveSelectedLabel('toString', { a: 'A' })).toBe('toString')
    expect(resolveSelectedLabel({ label: 'Own' }, items)).toBe('Own')
    expect(resolveSelectedLabel({ value: 'a' }, items)).toBe('Alpha')
    expect(resolveSelectedLabel('a', [{ items }])).toBe('Alpha')
    expect(resolveSelectedLabel('a', items, () => 'custom')).toBe('custom')
    expect(resolveSelectedLabels(['a', 'b'], items)).toEqual(['Alpha', 'b'])
  })
})

describe('item equality', () => {
  it('compares a null side by identity only', () => {
    expect(compareItemEquality(null, 'a', always)).toBe(false)
    expect(compareItemEquality(undefined, undefined, always)).toBe(true)
    // `null` and `undefined` are different values.
    expect(compareItemEquality(null, undefined, always)).toBe(false)
    expect(compareItemEquality('a', 'b', always)).toBe(true)
  })

  it('finds the first selected index in rendered order, not selection order', () => {
    const values = ['a', 'b', 'c']
    expect(findSelectionIndex(values, ['c', 'b'], defaultItemEquality, true)).toBe(1)
    expect(findSelectionIndex(values, 'c', defaultItemEquality, false)).toBe(2)
    expect(findSelectionIndex(values, 'z', defaultItemEquality, false)).toBeNull()
    // An array is a valid single value.
    const arrays = [['a'], ['b']]
    expect(findSelectionIndex(arrays, arrays[1], defaultItemEquality, false)).toBe(1)
  })

  it('does not match +0 for -0 with the default comparer in a list', () => {
    expect(findSelectionIndex([0, -0], [-0], defaultItemEquality, true)).toBe(1)
    expect(findSelectionIndex([0, -0], [0], defaultItemEquality, true)).toBe(0)
  })

  it('uses a custom comparer for a list', () => {
    expect(findSelectionIndex([{ id: 1 }, { id: 2 }], [{ id: 2 }], byId as never, true)).toBe(1)
    expect(selectedValueIncludes([{ id: 2 }], { id: 2 }, byId as never)).toBe(true)
    expect(selectedValueIncludes(undefined, 'a', defaultItemEquality)).toBe(false)
    expect(selectedValueIncludes([undefined], undefined, defaultItemEquality)).toBe(false)
  })

  it('re-elects the anchor only after the holder stops being selected', () => {
    const registry = ['a', 'b', 'c']
    // A later item keeps the earlier selected anchor.
    expect(resolveSelectedIndex(2, 'c', registry, ['b', 'c'], defaultItemEquality, 1)).toBe(1)
    // An earlier item takes over.
    expect(resolveSelectedIndex(0, 'a', registry, ['a', 'b'], defaultItemEquality, 1)).toBe(0)
    // The holder is no longer selected: the next selected item is elected.
    expect(resolveSelectedIndex(1, 'b', registry, ['c'], defaultItemEquality, 1)).toBe(2)
    // Another item that is not selected leaves the anchor.
    expect(resolveSelectedIndex(0, 'a', registry, ['c'], defaultItemEquality, 2)).toBe(2)
  })

  it('removes an item and reports a changed list as dirty', () => {
    expect(removeItem(['a', 'b'], 'a', defaultItemEquality)).toEqual(['b'])
    expect(isSelectedValueDirty(['a'], ['a'], defaultItemEquality)).toBe(false)
    expect(isSelectedValueDirty(['a'], ['b'], defaultItemEquality)).toBe(true)
    expect(isSelectedValueDirty(['a'], [], defaultItemEquality)).toBe(true)
    expect(isSelectedValueDirty('a', 'a', defaultItemEquality)).toBe(false)
  })
})
