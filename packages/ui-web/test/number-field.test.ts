import { afterEach, describe, expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import '../src/number-field/index'

const tick = () => new Promise((resolve) => setTimeout(resolve))

afterEach(() => {
  document.body.innerHTML = ''
})

function mount() {
  const container = document.createElement('div')
  container.innerHTML = `<hamur-number-field>
    <hamur-number-field-group>
      <hamur-number-field-decrement><button type="button" aria-label="Lower the price">−</button></hamur-number-field-decrement>
      <hamur-number-field-control><input aria-label="Price" /></hamur-number-field-control>
      <hamur-number-field-increment><button type="button" aria-label="Raise the price">+</button></hamur-number-field-increment>
    </hamur-number-field-group>
  </hamur-number-field>`
  document.body.append(container)
  return container
}

describe('NumberField', () => {
  it('keeps the aria-label of the buttons its Increment and Decrement wrap', async () => {
    const container = mount()
    await tick()
    const [decrement, increment] = container.querySelectorAll('button')
    expect(decrement.getAttribute('aria-label')).toBe('Lower the price')
    expect(increment.getAttribute('aria-label')).toBe('Raise the price')
  })
})

async function mountForm() {
  const form = document.createElement('form')
  form.innerHTML = `<hamur-number-field name="price" locale="en-US">
    <hamur-number-field-control><input aria-label="Price" /></hamur-number-field-control>
  </hamur-number-field>`
  const root = form.querySelector('hamur-number-field')! as HTMLElement & {
    value: number | null
    onValueCommitted: (value: number | null) => void
    formStateRestoreCallback(state: string, mode: 'restore'): void
  }
  root.value = 5
  const commits: (number | null)[] = []
  root.onValueCommitted = (value) => commits.push(value)
  document.body.append(form)
  await tick()
  const input = form.querySelector('input')!
  await userEvent.click(input)
  await userEvent.keyboard('{Control>}a{/Control}')
  return { form, root, input, commits }
}

describe('NumberField form restoration', () => {
  it.each(['reset', 'history', 'property'])('keeps %s after blur', async (action) => {
    const { form, root, input, commits } = await mountForm()
    await userEvent.keyboard('7')
    expect(input.value).toBe('7')
    expect(new FormData(form).get('price')).toBe('7')
    if (action === 'reset') form.reset()
    else if (action === 'history') root.formStateRestoreCallback('[9]', 'restore')
    else root.value = 9
    await tick()
    const expected = action === 'reset' ? 5 : 9
    expect(root.value).toBe(expected)
    expect(input.value).toBe(String(expected))
    expect(new FormData(form).get('price')).toBe(String(expected))
    input.blur()
    await tick()
    expect(new FormData(form).get('price')).toBe(String(expected))
    expect(commits).toEqual([])
  })

  it('keeps an invalid draft through unrelated updates until a same-value reset', async () => {
    const { form, root, input } = await mountForm()
    await userEvent.keyboard('-')
    expect(input.value).toBe('-')
    expect(form.checkValidity()).toBe(false)
    root.setAttribute('required', '')
    root.formStateRestoreCallback('broken', 'restore')
    await tick()
    expect(input.value).toBe('-')
    expect(form.checkValidity()).toBe(false)
    form.reset()
    await tick()
    expect(input.value).toBe('5')
    expect(form.checkValidity()).toBe(true)
  })
})
