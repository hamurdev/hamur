import { describe, expect, it, vi } from 'vitest'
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

  it('lets a plus replace a selected minus without admitting a second sign', async () => {
    const { user } = await render(
      <NumberField.Root defaultValue={-123} locale="en-US">
        <NumberField.Input aria-label="Amount" />
      </NumberField.Root>,
    )
    const input = screen.getByRole<HTMLInputElement>('textbox')
    await user.click(input)
    input.setSelectionRange(1, 1)
    await user.keyboard('+')
    expect(input).toHaveValue('-123')
    input.setSelectionRange(0, 1)
    await user.keyboard('+')
    expect(input).toHaveValue('+123')
    await user.tab()
    expect(input).toHaveValue('123')
  })

  it.each(['-', '+', 'abc'])('rejects "%s" between digits and keeps the caret', async (text) => {
    const onValueChange = vi.fn()
    const { user } = await render(
      <NumberField.Root locale="en-US" defaultValue={123} onValueChange={onValueChange}>
        <NumberField.Input aria-label="Amount" />
      </NumberField.Root>,
    )
    const input = screen.getByRole<HTMLInputElement>('textbox')
    await user.click(input)
    input.setSelectionRange(1, 1)
    await user.paste(text)
    expect(input).toHaveValue('123')
    expect(onValueChange).not.toHaveBeenCalled()

    await user.paste('9')
    expect(input).toHaveValue('1923')
  })

  it('keeps selected digits when the clipboard has no text', async () => {
    const onValueChange = vi.fn()
    const { user } = await render(
      <NumberField.Root defaultValue={123} onValueChange={onValueChange}>
        <NumberField.Input aria-label="Amount" />
      </NumberField.Root>,
    )
    const input = screen.getByRole<HTMLInputElement>('textbox')
    await user.click(input)
    input.setSelectionRange(1, 2)
    await user.paste('')
    expect(input).toHaveValue('123')
    expect(onValueChange).not.toHaveBeenCalled()

    await user.paste('9')
    expect(input).toHaveValue('193')
  })

  it.each(['en-US', 'fr-FR'])(
    'reads a grouped paste in %s and removes grouping on blur when useGrouping is false',
    async (locale) => {
      const onValueChange = vi.fn()
      const format = { useGrouping: false }
      const { user } = await render(
        <NumberField.Root locale={locale} format={format} step="any" onValueChange={onValueChange}>
          <NumberField.Input aria-label="Amount" />
        </NumberField.Root>,
      )
      const input = screen.getByRole('textbox')
      const grouped = new Intl.NumberFormat(locale).format(1234.56)
      await user.click(input)
      await user.paste(grouped)
      expect(input).toHaveValue(grouped)
      expect(onValueChange).toHaveBeenLastCalledWith(1234.56, expect.anything())

      await user.tab()
      expect(input).toHaveValue(new Intl.NumberFormat(locale, format).format(1234.56))
    },
  )
})
