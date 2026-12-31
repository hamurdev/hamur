import { describe, expect, it, vi } from 'vitest'
import {
  balanceDuration,
  durationFromMilliseconds,
  durationToMilliseconds,
  formatDurationLong,
  getDurationListFormat,
  getDurationNumberFormat,
  getDurationSeparator,
} from '../src/duration'
import type { DurationLargestUnit } from '../src/duration'

describe('duration: the string and its milliseconds', () => {
  it.each([
    { text: 'PT1H30M', ms: 5400000 },
    { text: 'PT90M', ms: 5400000 },
    { text: 'P2DT3H', ms: 183600000 },
    { text: 'P1D', ms: 86400000 },
    { text: 'PT0S', ms: 0 },
    { text: 'P0D', ms: 0 },
    { text: 'PT0.25S', ms: 250 },
    { text: 'PT0.250S', ms: 250 },
    { text: 'PT1.5S', ms: 1500 },
    { text: 'PT0.007S', ms: 7 },
  ])('reads $text', ({ text, ms }) => {
    expect(durationToMilliseconds(text)).toBe(ms)
  })

  it.each([
    { text: 'P1M' },
    { text: 'P1Y' },
    { text: 'P1W' },
    { text: '-PT1H' },
    { text: 'PT-1H' },
    { text: '+PT1H' },
    { text: 'P' },
    { text: 'PT' },
    { text: 'P1DT' },
    { text: 'PT1.5H' },
    { text: 'PT0.1234S' },
    { text: 'PT30M1H' },
    { text: '1h 30m' },
    { text: 'pt1h' },
    { text: '01:30' },
    { text: '' },
    { text: 'PT99999999999999999H' },
    { text: null },
    { text: 5400000 },
  ])('rejects $text', ({ text }) => {
    expect(durationToMilliseconds(text)).toBe(null)
  })

  it.each<{ largestUnit: DurationLargestUnit; text: string }>([
    { largestUnit: 'days', text: 'P2DT1H1M1.05S' },
    { largestUnit: 'hours', text: 'PT49H1M1.05S' },
    { largestUnit: 'minutes', text: 'PT2941M1.05S' },
    { largestUnit: 'seconds', text: 'PT176461.05S' },
  ])('balances to $largestUnit and reads its own string back', ({ largestUnit, text }) => {
    expect(durationFromMilliseconds(176461050, largestUnit)).toBe(text)
    expect(durationToMilliseconds(text)).toBe(176461050)
  })

  it('writes hours on top by default, zero as PT0S, and rounds to a millisecond', () => {
    expect(durationFromMilliseconds(172800000)).toBe('PT48H')
    expect(durationFromMilliseconds(172800000, 'days')).toBe('P2D')
    expect(durationFromMilliseconds(0)).toBe('PT0S')
    expect(durationFromMilliseconds(0, 'days')).toBe('PT0S')
    expect(durationFromMilliseconds(999.6)).toBe('PT1S')
  })

  it.each([
    { ms: -1 },
    { ms: Number.NaN },
    { ms: Number.POSITIVE_INFINITY },
    { ms: Number.MAX_SAFE_INTEGER + 1 },
  ])('has no string for $ms', ({ ms }) => {
    expect(durationFromMilliseconds(ms)).toBe(null)
  })

  it('reads the longest string it writes back', () => {
    const text = durationFromMilliseconds(Number.MAX_SAFE_INTEGER)
    expect(durationToMilliseconds(text)).toBe(Number.MAX_SAFE_INTEGER)
  })
})

describe('duration: formatter cache', () => {
  it.each([
    { kind: 'inherited', options: Object.create({ minimumIntegerDigits: 2 }), region: 'US' },
    {
      kind: 'hidden',
      options: Object.defineProperty({}, 'minimumIntegerDigits', { value: 2 }),
      region: 'GB',
    },
    { kind: 'custom JSON', options: { minimumIntegerDigits: 2, toJSON: () => ({}) }, region: 'IE' },
  ])('keeps $kind options independent of the default in either order', ({ options, region }) => {
    const plainFirst = `en-${region}`
    const specialFirst = `en-${region}-x-reverse`
    expect(getDurationNumberFormat(plainFirst, {}).format(5)).toBe('5')
    expect(getDurationNumberFormat(plainFirst, options).format(5)).toBe('05')
    expect(getDurationNumberFormat(specialFirst, options).format(5)).toBe('05')
    expect(getDurationNumberFormat(specialFirst, {}).format(5)).toBe('5')
  })

  it('lets Intl read an accessor once per call without priming the ordinary cache', () => {
    let digits = 1
    const options = {
      get minimumIntegerDigits() {
        return ++digits
      },
    }
    expect(getDurationNumberFormat('en-CA', options).format(5)).toBe('05')
    expect(getDurationNumberFormat('en-CA', options).format(5)).toBe('005')
    expect(getDurationNumberFormat('en-CA', { minimumIntegerDigits: 2 }).format(5)).toBe('05')
  })

  it('reuses equivalent options in either order and picks up changes in place', () => {
    const options = { useGrouping: false, minimumIntegerDigits: 2 }
    const original = getDurationNumberFormat('en-AU', options)
    const reordered = { minimumIntegerDigits: 2, useGrouping: false }
    expect(getDurationNumberFormat('en-AU', reordered)).toBe(original)
    options.minimumIntegerDigits = 3
    expect(getDurationNumberFormat('en-AU', options).format(5)).toBe('005')
    expect(original.format(5)).toBe('05')
  })

  it('reuses the formatters when only the displayed amount changes', () => {
    const locale = 'en-NZ'
    const number = vi.spyOn(Intl, 'NumberFormat')
    try {
      expect(formatDurationLong(balanceDuration(5000, 'hours'), locale)).toBe('5 seconds')
      expect(formatDurationLong(balanceDuration(6000, 'hours'), locale)).toBe('6 seconds')
      expect(number).toHaveBeenCalledTimes(1)
    } finally {
      number.mockRestore()
    }
  })

  it('falls back to English for an unsupported locale', () => {
    expect(getDurationNumberFormat('zz-ZZ', {}).resolvedOptions().locale).toBe('en-US')
    expect(getDurationListFormat('zz-ZZ', 'long').resolvedOptions().locale).toBe('en-US')
    expect(getDurationSeparator('zz-ZZ')).toBe(getDurationSeparator('en-US'))
  })
})

describe('duration: texts', () => {
  it('leaves the milliseconds out unless asked, and names a zero by its unit', () => {
    const units = balanceDuration(3600250, 'hours')
    expect(formatDurationLong(units, 'en-US')).toBe('1 hour')
    expect(formatDurationLong(units, 'en-US', { milliseconds: true })).toBe(
      '1 hour, 250 milliseconds',
    )
    const zero = balanceDuration(0, 'hours')
    expect(formatDurationLong(zero, 'en-US')).toBe('0 seconds')
    expect(formatDurationLong(zero, 'en-US', { zeroUnit: 'minutes' })).toBe('0 minutes')
  })

  it('uses a colon when the hour and minute separators contain different unit labels', () => {
    const formatToParts = vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts')
    try {
      formatToParts.mockReturnValueOnce([
        { type: 'hour', value: '01' },
        { type: 'literal', value: ' h ' },
        { type: 'minute', value: '04' },
        { type: 'literal', value: ' min ' },
        { type: 'second', value: '05' },
        { type: 'literal', value: ' s' },
      ])
      expect(getDurationSeparator('fr-CA')).toBe(':')
    } finally {
      formatToParts.mockRestore()
    }
  })

  it('takes the time separator of the locale, and the English one for a locale it cannot read', () => {
    expect(getDurationSeparator('en-US')).toBe(':')
    expect(getDurationSeparator('fi-FI')).toBe('.')
    expect(getDurationSeparator('not a locale')).toBe(':')
  })
})
