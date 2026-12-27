import { describe, expect, it } from 'vitest'
import { screen } from '@mui/internal-test-utils'
import { NumberField } from '@base-ui/react/number-field'
import { createRenderer } from '#test-utils'

describe('NumberField digits', () => {
  const { render } = createRenderer()

  for (const [locale, text] of [
    ['hi-IN', '१२३.४५'],
    ['ar-EG', '١٢٣٫٤٥'],
    ['fa-IR', '۱۲۳٫۴۵'],
    ['th-TH', '๑๒๓.๔๕'],
    ['ja-JP', '１２３．４５'],
    ['tr-TR', '123,45'],
    ['de-DE', '123,45'],
  ]) {
    for (const method of ['keyboard', 'paste'] as const) {
      it(`reads ${text} via ${method} in ${locale}`, async () => {
        const { user } = await render(
          <NumberField.Root locale={locale} step="any">
            <NumberField.Input aria-label="Amount" />
          </NumberField.Root>,
        )
        const input = screen.getByRole('textbox')
        await user.click(input)
        await user[method](text)
        await user.tab()
        expect(input).toHaveValue(new Intl.NumberFormat(locale).format(123.45))
      })
    }
  }
})
