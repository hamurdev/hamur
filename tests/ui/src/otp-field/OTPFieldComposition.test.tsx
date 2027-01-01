import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { shadowContainer } from '../neutral/shadow'
import { OTPField } from '@base-ui/react/otp-field'
import { createRenderer } from '#test-utils'
import { act, fireEvent, screen } from '@mui/internal-test-utils'

/** A slot replaced while an IME composes in it. Written once in the neutral form. */

function Code(props: { slot: string; onValueChange: (value: string) => void }) {
  return (
    <OTPField.Root length={2} onValueChange={props.onValueChange}>
      <OTPField.Input key={props.slot} data-testid="first" />
      <OTPField.Input data-testid="second" />
    </OTPField.Root>
  )
}

const first = () => screen.getByTestId<HTMLInputElement>('first')

describe('OTPField composition', () => {
  const { render } = createRenderer()

  it('submits the local shadow form when the document repeats its id', async () => {
    const { container } = shadowContainer()
    const outside = document.createElement('form')
    outside.id = 'verify'
    document.body.append(outside)
    onTestFinished(() => outside.remove())
    const wrongSubmit = vi.fn((event: Event) => event.preventDefault())
    outside.addEventListener('submit', wrongSubmit)
    await render(
      <div>
        <form id="verify" />
        <OTPField.Root length={1} name="code" form="verify" autoSubmit>
          <OTPField.Input data-testid="digit" />
        </OTPField.Root>
      </div>,
      { container },
    )
    const submit = vi.fn((event: Event) => event.preventDefault())
    container.querySelector('form')!.addEventListener('submit', submit)
    await fireEvent.input(container.querySelector('[data-testid="digit"]')!, {
      target: { value: '3' },
    })
    expect(wrongSubmit).not.toHaveBeenCalled()
    expect(submit).toHaveBeenCalledTimes(1)
  })

  for (const digits of ['١٢', '१२']) {
    for (const method of ['keyboard', 'paste'] as const) {
      it(`accepts decimal code ${digits} via ${method}`, async () => {
        const onValueChange = vi.fn()
        const { user } = await render(<Code slot="first" onValueChange={onValueChange} />)
        await user.click(first())
        await user[method](digits)
        expect(first()).toHaveValue('1')
        expect(screen.getByTestId('second')).toHaveValue('2')
        expect(onValueChange.mock.lastCall?.[0]).toBe('12')
      })
    }
  }

  it('counts each unrestricted Unicode code point as one slot', async () => {
    const onValueComplete = vi.fn()
    const { user } = await render(
      <OTPField.Root length={2} validationType="none" onValueComplete={onValueComplete}>
        <OTPField.Input data-testid="first" />
        <OTPField.Input data-testid="second" />
      </OTPField.Root>,
    )
    const second = screen.getByTestId('second')
    await user.click(first())
    await user.paste('😀')
    expect(onValueComplete).not.toHaveBeenCalled()
    expect(first()).toHaveValue('😀')
    expect(second).toHaveValue('')
    expect(second).toHaveFocus()
    await user.paste('B')
    expect(onValueComplete.mock.calls[0][0]).toBe('😀B')
    expect(second).toHaveValue('B')
    await user.keyboard('{Home}{Delete}')
    expect(first()).toHaveValue('B')
    expect(second).toHaveValue('')
  })

  it.each([
    { name: 'read-only', lock: { readOnly: true } },
    { name: 'disabled', lock: { disabled: true } },
  ])('discards an unfinished composition when the group becomes $name', async ({ lock }) => {
    const onValueChange = vi.fn()
    const { setProps } = await render(
      <OTPField.Root length={2} defaultValue="1" onValueChange={onValueChange}>
        <OTPField.Input data-testid="first" />
        <OTPField.Input />
      </OTPField.Root>,
    )
    const slot = first()
    await act(async () => slot.focus())
    await fireEvent.compositionStart(slot, { data: '' })
    await fireEvent.input(slot, { target: { value: '2' } })
    expect(slot).toHaveValue('2')
    expect(onValueChange).not.toHaveBeenCalled()

    await setProps(lock)
    expect(slot).toHaveValue('1')
    await fireEvent.input(slot, { target: { value: '2' } })
    expect(slot).toHaveValue('1')
    await setProps({ readOnly: false, disabled: false })
    await fireEvent.compositionEnd(slot, { data: '2' })
    expect(slot).toHaveValue('1')
    expect(onValueChange).not.toHaveBeenCalled()

    await fireEvent.input(slot, { target: { value: '3' } })
    expect(onValueChange.mock.calls.map(([value]) => value)).toEqual(['3'])
    expect(slot).toHaveValue('3')
  })

  it('takes what is typed in a slot that replaced the composing one', async () => {
    const onValueChange = vi.fn()
    const { setProps } = await render(<Code slot="one" onValueChange={onValueChange} />)
    const replaced = first()
    await act(async () => replaced.focus())
    await fireEvent.compositionStart(replaced, { data: '' })
    await fireEvent.input(replaced, { target: { value: 'い' } })
    expect(replaced.value).toBe('い')

    await setProps({ slot: 'two' })
    expect(first()).not.toBe(replaced)
    expect(first().value).toBe('')

    await act(async () => first().focus())
    await fireEvent.input(first(), { target: { value: '1' } })
    expect(onValueChange.mock.calls.map((call) => call[0])).toEqual(['1'])
    expect(first().value).toBe('1')
  })
})
