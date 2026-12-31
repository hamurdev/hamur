import { createSignal, flush } from 'solid-js'
import { render } from '@solidjs/testing-library'
import { Editable } from '../src/editable'

it('updates a function child without remounting the validation and form inputs', () => {
  const [readOnly, setReadOnly] = createSignal(false)
  const { container } = render(() => (
    <Editable.Root readOnly={readOnly()} defaultValue="Alex" name="name">
      {(state) => (state.readOnly ? 'Locked' : 'Edit')}
    </Editable.Root>
  ))
  flush()
  const validation = container.querySelector('input[aria-hidden="true"]')
  const named = container.querySelector<HTMLInputElement>('input[name="name"]')
  expect(validation).not.toBeNull()
  expect(named?.value).toBe('Alex')
  expect(container.textContent).toContain('Edit')
  setReadOnly(true)
  flush()
  expect(container.textContent).toContain('Locked')
  expect(container.querySelector('input[aria-hidden="true"]')).toBe(validation)
  expect(container.querySelector('input[name="name"]')).toBe(named)
})

it('resolves a zero-argument accessor without passing it the part state', () => {
  const [text, setText] = createSignal('First')
  const child = vi.fn(() => text())
  const { container } = render(() => <Editable.Root>{child}</Editable.Root>)
  flush()
  expect(container.textContent).toContain('First')
  setText('Second')
  flush()
  expect(container.textContent).toContain('Second')
  expect(child).toHaveBeenLastCalledWith()
})

it('follows newly read state fields without remounting an unchanged child', () => {
  const [readOnly, setReadOnly] = createSignal(false)
  const [required, setRequired] = createSignal(false)
  const { container } = render(() => (
    <Editable.Root readOnly={readOnly()} required={required()}>
      {(state) => {
        if (!state.readOnly) return <button>Edit</button>
        return state.required ? 'Required' : 'Optional'
      }}
    </Editable.Root>
  ))
  flush()
  const button = container.querySelector('button')!
  button.focus()
  expect(document.activeElement).toBe(button)
  setRequired(true)
  flush()
  expect(document.activeElement).toBe(button)
  setReadOnly(true)
  flush()
  expect(container.textContent).toContain('Required')
  setRequired(false)
  flush()
  expect(container.textContent).toContain('Optional')
})
