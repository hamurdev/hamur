import { describe, expect, it } from 'vitest'
import {
  formatNumberFieldValue,
  getAllowedNonNumericKeys,
  getNumberFieldBlurAction,
  getNumberFieldChangeAction,
  getNumberFieldPasteResult,
} from '../src/number-field'

describe('NumberField clipboard input', () => {
  const format = { useGrouping: false }

  it.each([
    ['en-US', '1,234.5'],
    ['fr-FR', '1\u202f234,5'],
    ['fr-FR', '1\u00a0234,5'],
    ['de-CH', "1'234.5"],
    ['de-DE', '1.234,5'],
  ])('keeps %s grouped input %s editable with display grouping off', (locale, text) => {
    const paste = getNumberFieldPasteResult('', 0, 0, text, locale, format)
    expect(paste?.value).toBe(1234.5)
    const keys = getAllowedNonNumericKeys(locale, format, -Infinity, false)
    expect(getNumberFieldChangeAction(text + '6', keys, locale, format)).toEqual({
      type: 'text',
      value: 1234.56,
    })
    expect(formatNumberFieldValue(1234.56, locale, format)).toBe(
      new Intl.NumberFormat(locale, format).format(1234.56),
    )
  })

  it('uses the locale group widths without consuming partial groups or decimal points', () => {
    const paste = (text: string, locale: string) =>
      getNumberFieldPasteResult('', 0, 0, text, locale, format)
    expect(paste('12,34,567', 'hi-IN')?.value).toBe(1234567)
    expect(paste('12,34,567', 'en-US')).toBeNull()
    expect(paste('1,2', 'en-US')).toBeNull()
    expect(paste('1.5', 'de-DE')?.value).toBe(1.5)
    expect(paste('1.234', 'de-DE')?.value).toBe(1.234)
  })

  it.each(['-0%', '-0‰', '-0'])('retains the sign of %s through paste and blur', (text) => {
    const percent = { style: 'percent' } as const
    const paste = getNumberFieldPasteResult('', 0, 0, text, 'en-US', percent)
    expect(paste?.value).toBe(-0)
    const blur = getNumberFieldBlurAction({
      inputValue: text,
      value: null,
      hadManualInput: true,
      hadPendingProgrammaticChange: false,
      locale: 'en-US',
      format: percent,
    })
    expect(blur).toMatchObject({ type: 'commit', value: -0 })
  })
})
