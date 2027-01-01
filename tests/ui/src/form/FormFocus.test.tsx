import { Field } from '@base-ui/react/field'
import { Form } from '@base-ui/react/form'
import { NumberField } from '@base-ui/react/number-field'
import { Switch } from '@base-ui/react/switch'
import { screen } from '@mui/internal-test-utils'
import { createRenderer, isJSDOM } from '#test-utils'
import { expect, it, onTestFinished, vi } from 'vitest'
import { DEFAULT_VALIDITY_STATE } from '../../../../packages/ui-core/src/field'
import { focusFirstInvalid, focusFirstInvalidWithin } from '../../../../packages/ui-core/src/form'

const { render } = createRenderer()

it('selects invalid input text in a form in another frame', () => {
  const frame = document.body.appendChild(document.createElement('iframe'))
  onTestFinished(() => frame.remove())
  const doc = frame.contentDocument!
  const input = doc.body.appendChild(doc.createElement('input'))
  input.value = 'bad'
  input.setSelectionRange(1, 1)
  const field = {
    name: 'email',
    controlRef: { current: input },
    getValue: () => input.value,
    validate() {},
    validityData: {
      state: { ...DEFAULT_VALIDITY_STATE, valid: false },
      value: input.value,
      initialValue: '',
      error: 'Invalid email',
      errors: ['Invalid email'],
    },
  }
  expect(focusFirstInvalid({ fields: new Map([['email', field]]) })).toBe(true)
  expect(doc.activeElement).toBe(input)
  expect([input.selectionStart, input.selectionEnd]).toEqual([0, 3])
})

it.skipIf(isJSDOM)('focuses the next invalid field when the first is hidden', async () => {
  const submit = vi.fn()
  const { user } = await render(
    <Form onFormSubmit={submit}>
      <div hidden>
        <Field.Root name="hidden">
          <Field.Control required data-testid="hidden" />
        </Field.Root>
      </div>
      <Field.Root name="visible">
        <Field.Control required />
      </Field.Root>
      <button type="submit">Send</button>
    </Form>,
  )
  await user.click(screen.getByRole('button'))
  expect(screen.getByTestId('hidden')).toHaveAttribute('aria-invalid', 'true')
  expect(screen.getByRole('textbox')).toHaveFocus()
  expect(submit).not.toHaveBeenCalled()
})

it('tries controls in panel order and respects focus redirects', () => {
  const panel = document.body.appendChild(document.createElement('div'))
  onTestFinished(() => panel.remove())
  const skipped = panel.appendChild(document.createElement('div'))
  const first = panel.appendChild(document.createElement('input'))
  const second = panel.appendChild(document.createElement('input'))
  const target = panel.appendChild(document.createElement('button'))
  const focus = () =>
    focusFirstInvalidWithin({ fields: new Map() }, panel, [second, first, skipped])
  expect(focus()).toBe(first)
  expect(first).toHaveFocus()
  first.blur()
  first.addEventListener('focus', () => target.focus())
  expect(focus()).toBeNull()
  expect(target).toHaveFocus()
  // The redirect now lands back on the button that was already focused.
  expect(focus()).toBeNull()
  expect(target).toHaveFocus()
})

it('restores validation and focus to the previous control when the active one unmounts', async () => {
  const submit = vi.fn()
  function Choices({ extra }: { extra: boolean }) {
    return (
      <Form onFormSubmit={submit}>
        <Field.Root name="consent">
          <Switch.Root required aria-label="Original" />
          {extra && <Switch.Root defaultChecked aria-label="Additional" />}
        </Field.Root>
        <button type="submit">Send</button>
      </Form>
    )
  }
  const { user, setProps } = await render(<Choices extra />)
  const send = screen.getByRole('button')
  await user.click(send)
  expect(submit.mock.calls[0][0]).toEqual({ consent: true })
  await setProps({ extra: false })
  const original = screen.getByRole('switch')
  await user.click(send)
  expect(submit).toHaveBeenCalledTimes(1)
  expect(original).toHaveFocus()
  expect(original).toHaveAttribute('aria-invalid', 'true')
})

it('focuses the visible number input after a sibling control unmounts', async () => {
  const submit = vi.fn()
  function Amount({ extra }: { extra: boolean }) {
    return (
      <Form onFormSubmit={submit}>
        <Field.Root name="amount">
          <NumberField.Root required>
            <NumberField.Input aria-label="Original" />
          </NumberField.Root>
          {extra && (
            <NumberField.Root defaultValue={9}>
              <NumberField.Input aria-label="Additional" />
            </NumberField.Root>
          )}
        </Field.Root>
        <button type="submit">Send</button>
      </Form>
    )
  }
  const { user, setProps } = await render(<Amount extra />)
  const send = screen.getByRole('button')
  await user.click(send)
  expect(submit.mock.calls[0][0]).toEqual({ amount: 9 })
  await setProps({ extra: false })
  await user.click(send)
  expect(submit).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('textbox')).toHaveFocus()
})
