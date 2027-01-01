import { expect, it } from 'vitest'
import {
  getMentionInputQuery,
  getTokenFieldQuery,
  normalizeMentionInputTriggers,
} from '@hamur/ui-core'
import { getFilter } from '../src/filter'
import { mentionInputKind } from '../src/mention-input'
import { tokenFieldKind } from '../src/token-field'

const { triggers } = normalizeMentionInputTriggers('@')
const names = ['Alice Johnson', 'Emma Larsen']

for (const [component, kind, query] of [
  [
    'MentionInput',
    mentionInputKind,
    getMentionInputQuery({
      value: '@al',
      selectionStart: 3,
      selectionEnd: 3,
      triggers,
    }),
  ],
  [
    'TokenField',
    tokenFieldKind,
    getTokenFieldQuery({
      value: [{ type: 'text', text: '@al' }],
      selection: { anchor: 3, focus: 3 },
      triggers,
    }),
  ],
] as const) {
  it(`${component} suggests only Alice Johnson for @al`, () => {
    const { filter } = kind.aria({ box: {} } as never, { locale: 'en-US' } as never)
    expect(query?.text).toBe('al')
    expect(names.filter((name) => filter!(name, query!.text))).toEqual(['Alice Johnson'])
  })
}

it('reuses cached filters regardless of collator option order', () => {
  const filter = getFilter({ locale: 'en-US', numeric: true, caseFirst: 'upper' })
  const reordered = getFilter({ locale: 'en-US', caseFirst: 'upper', numeric: true })
  const different = getFilter({ locale: 'en-US', caseFirst: 'upper', numeric: false })

  expect(reordered).toBe(filter)
  expect(different).not.toBe(filter)
})

it.each(['base', 'case'] as const)('matches sharp s with %s sensitivity', (sensitivity) => {
  const filter = getFilter({ locale: 'de', sensitivity })
  const collator = new Intl.Collator('de', { usage: 'search', sensitivity })
  for (const item of ['ß', 'ẞ', 'ss', 'SS']) {
    for (const query of ['ß', 'ẞ', 'ss', 'SS']) {
      const expected = collator.compare(item, query) === 0
      expect(filter.contains(item, query), item + query).toBe(expected)
      expect(filter.startsWith(item, query), item + query).toBe(expected)
      expect(filter.endsWith(item, query), item + query).toBe(expected)
    }
  }
})

it('preserves fixed-width search results around word boundaries', () => {
  const collator = new Intl.Collator('en-US', {
    usage: 'search',
    sensitivity: 'base',
    ignorePunctuation: true,
  })
  const filter = getFilter({ locale: 'en-US' })
  for (const name of [
    ...names,
    'Emma-Larsen',
    "Emma'Larsen",
    'Emma,Larsen',
    'Emma/Larsen',
    'Emma\u00a0Larsen',
    'Emma—Larsen',
    'New-York',
  ]) {
    for (const query of [
      'al',
      'emmal',
      'alarsen',
      'emma',
      'larsen',
      'a l',
      'a-l',
      'a,l',
      "a'l",
      'a/l',
      'newyork',
      'new-york',
      ' ',
      '-',
    ]) {
      const match = (start: number) =>
        collator.compare(name.slice(start, start + query.length), query) === 0
      const last = name.length - query.length
      const expected = Array.from({ length: last + 1 }, (_, index) => match(index))
      expect(filter.contains(name, query), name + query).toBe(expected.includes(true))
      expect(filter.startsWith(name, query)).toBe(match(0))
      expect(filter.endsWith(name, query)).toBe(last >= 0 && match(last))
    }
  }
})
