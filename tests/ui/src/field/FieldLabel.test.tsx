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
