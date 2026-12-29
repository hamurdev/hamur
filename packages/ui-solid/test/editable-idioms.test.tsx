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
