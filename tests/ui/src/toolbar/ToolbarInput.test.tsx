import { expect, it } from 'vitest'
import { Toolbar } from '@base-ui/react/toolbar'
import { screen } from '@mui/internal-test-utils'
import { createRenderer } from '#test-utils'

const { render } = createRenderer()

function Group({ disabled }: { disabled: boolean }) {
  return (
    <Toolbar.Root>
      <Toolbar.Group disabled={disabled}>
        <Toolbar.Input data-testid="field" />
        <Toolbar.Input data-testid="fixed" readOnly />
      </Toolbar.Group>
    </Toolbar.Root>
  )
}

it('keeps a disabled focusable input read-only until enabled', async () => {
  const { setProps } = await render(<Group disabled />)
  const field = screen.getByTestId('field')
  expect(field).toHaveAttribute('readonly')
  expect(field).not.toHaveAttribute('disabled')
  await setProps({ disabled: false })
  expect(field).not.toHaveAttribute('readonly')
  expect(screen.getByTestId('fixed')).toHaveAttribute('readonly')
})

function Bar({ disabled }: { disabled: boolean }) {
  return (
    <Toolbar.Root disabled={disabled}>
      <Toolbar.Input data-testid="field" />
    </Toolbar.Root>
  )
}

it('follows the root when it is disabled and enabled again', async () => {
  const { setProps } = await render(<Bar disabled={false} />)
  const field = screen.getByTestId('field')
  expect(field).not.toHaveAttribute('readonly')
  await setProps({ disabled: true })
  expect(field).toHaveAttribute('readonly')
  await setProps({ disabled: false })
  expect(field).not.toHaveAttribute('readonly')
})

it('natively disables a non-focusable disabled input', async () => {
  await render(
    <Toolbar.Root>
      <Toolbar.Input disabled focusableWhenDisabled={false} />
    </Toolbar.Root>,
  )
  expect(screen.getByRole('textbox')).toHaveAttribute('disabled')
})

type Source = 'toolbar' | 'group' | 'item'

function Authored({
  disabled,
  readOnly,
  source = 'toolbar',
}: {
  disabled: boolean
  readOnly: boolean
  source?: Source
}) {
  return (
    <Toolbar.Root disabled={source === 'toolbar' && disabled}>
      <Toolbar.Group disabled={source === 'group' && disabled}>
        <Toolbar.Input disabled={source === 'item' && disabled} readOnly={readOnly} />
      </Toolbar.Group>
    </Toolbar.Root>
  )
}

it.each(['toolbar', 'group', 'item'] as const)(
  'keeps an authored readOnly added while the %s is disabled',
  async (source) => {
    const { setProps } = await render(
      <Authored source={source} disabled={false} readOnly={false} />,
    )
    const input = screen.getByRole('textbox')
    expect(input).not.toHaveAttribute('readonly')
    await setProps({ disabled: true, readOnly: false })
    expect(input).toHaveAttribute('readonly')
    await setProps({ disabled: true, readOnly: true })
    await setProps({ disabled: false, readOnly: true })
    expect(input).toHaveAttribute('readonly')
  },
)

it('keeps a disabled input read-only when the author removes readOnly', async () => {
  const { setProps } = await render(<Authored disabled readOnly />)
  const input = screen.getByRole('textbox')
  expect(input).toHaveAttribute('readonly')
  await setProps({ disabled: true, readOnly: false })
  expect(input).toHaveAttribute('readonly')
  await setProps({ disabled: false, readOnly: false })
  expect(input).not.toHaveAttribute('readonly')
})

it('allows read-only shortcuts while blocking typing and submission', async () => {
  await render(
    <Toolbar.Root>
      <Toolbar.Input disabled />
    </Toolbar.Root>,
  )
  const input = screen.getByRole('textbox')
  const allowed = (key: string, modifiers: KeyboardEventInit = {}) =>
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...modifiers }),
    )
  expect(allowed('a', { ctrlKey: true })).toBe(true)
  expect(allowed('c', { metaKey: true })).toBe(true)
  expect(allowed('f', { ctrlKey: true })).toBe(true)
  expect(allowed('ArrowLeft', { shiftKey: true })).toBe(true)
  expect(allowed('Tab')).toBe(true)
  expect(allowed('x')).toBe(false)
  expect(allowed('Enter')).toBe(false)
  expect(allowed('ArrowUp')).toBe(false)
  expect(allowed('ArrowDown')).toBe(false)
})
