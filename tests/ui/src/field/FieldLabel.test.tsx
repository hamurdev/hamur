import { describe, expect, it, vi } from 'vitest'
import { Field } from '@base-ui/react/field'
import { createRenderer } from '#test-utils'
import { act, fireEvent, screen } from '@mui/internal-test-utils'

describe('Field label', () => {
  const { render } = createRenderer()

  it('leaves focus on a help link inside the label', async () => {
    await render(
      <Field.Root>
        <Field.Label nativeLabel={false} render={<div />}>
          Account <a href="#help">Help</a>
        </Field.Label>
        <Field.Control />
      </Field.Root>,
    )
    const link = screen.getByRole('link')
    link.focus()
    await fireEvent.click(link)
    expect(link).toHaveFocus()
  })
})

describe('Field control', () => {
  const { render } = createRenderer()

  it.each([
    { name: 'drops', canceled: false },
    { name: 'keeps', canceled: true },
  ])('$name debounced validation on form reset', async ({ canceled }) => {
    const validate = vi.fn((_value: unknown) => 'Invalid x')
    await render(
      <form data-testid="form">
        <Field.Root validate={validate} validationMode="onChange" validationDebounceTime={100}>
          <Field.Control />
        </Field.Root>
      </form>,
    )
    const input = screen.getByRole('textbox') as HTMLInputElement
    const form = screen.getByTestId('form') as HTMLFormElement
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      await fireEvent.input(input, { target: { value: 'x' } })
      expect(validate).not.toHaveBeenCalled()
      if (canceled)
        form.addEventListener('reset', (event) => event.preventDefault(), { once: true })
      await act(async () => form.reset())
      expect(input).toHaveValue(canceled ? 'x' : '')
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100)
      })
      expect(validate.mock.calls.map(([value]) => value)).toEqual(canceled ? ['x'] : [])
      expect(input.validity.customError).toBe(canceled)
    } finally {
      vi.useRealTimers()
    }
  })

  it.each([
    { name: 'drops', canceled: false },
    { name: 'keeps', canceled: true },
  ])('$name pending validation on form reset (canceled: $canceled)', async ({ canceled }) => {
    const result = Promise.withResolvers<string>()
    const validate = vi.fn((_value: unknown) => result.promise)
    const { user } = await render(
      <form data-testid="form">
        <Field.Root validate={validate} validationMode="onChange">
          <Field.Control />
          <Field.Error data-testid="error" />
        </Field.Root>
      </form>,
    )
    const input = screen.getByRole('textbox') as HTMLInputElement
    const form = screen.getByTestId('form') as HTMLFormElement
    await user.type(input, 'x')
    expect(validate.mock.calls.map(([value]) => value)).toEqual(['x'])
    expect(input.validity.customError).toBe(false)

    if (canceled) form.addEventListener('reset', (event) => event.preventDefault(), { once: true })
    await act(async () => form.reset())
    expect(input).toHaveValue(canceled ? 'x' : '')
    await act(async () => result.resolve('Invalid x'))

    expect(input.validity.customError).toBe(canceled)
    expect(screen.queryByTestId('error')?.textContent ?? '').toBe(canceled ? 'Invalid x' : '')
  })

  it.each([
    { name: 'during composition', isComposing: true, keyCode: 13 },
    { name: 'after compositionend', isComposing: false, keyCode: 229 },
  ])('leaves IME Enter $name to the input', async ({ isComposing, keyCode }) => {
    const validate = vi.fn((_value: unknown) => null)
    await render(
      <Field.Root validate={validate}>
        <Field.Label>Name</Field.Label>
        <Field.Control defaultValue="名前" />
      </Field.Root>,
    )
    const control = screen.getByRole('textbox', { name: 'Name' })
    await act(async () => control.focus())
    await fireEvent.keyDown(control, { key: 'Enter', isComposing, keyCode })
    expect(control).not.toHaveAttribute('data-touched')
    expect(validate).not.toHaveBeenCalled()

    await fireEvent.keyDown(control, { key: 'Enter', keyCode: 13 })
    expect(control).toHaveAttribute('data-touched')
    expect(validate).toHaveBeenCalledTimes(1)
    expect(validate.mock.calls[0][0]).toBe('名前')
  })
})
