import { afterEach, describe, expect, it } from 'vitest'
import { commands, userEvent } from 'vitest/browser'
import '../src/field/index'
import '../src/listbox/index'
import '../src/select/index'
import '../src/combobox/index'
import '../src/autocomplete/index'

const tick = () => new Promise((resolve) => setTimeout(resolve, 20))

afterEach(() => {
  document.body.innerHTML = ''
})

async function mount(html: string) {
  const container = document.createElement('div')
  container.innerHTML = html
  document.body.append(container)
  await tick()
  return container
}

const entries = (form: HTMLFormElement) => [...new FormData(form).entries()]

async function mountAutocompleteForm(value: string) {
  const page = document.createElement('div')
  page.innerHTML = `
    <form>
      <hamur-autocomplete name="fruit" mode="both">
        <hamur-autocomplete-input><input aria-label="Fruit" /></hamur-autocomplete-input>
        <hamur-autocomplete-portal>
          <hamur-autocomplete-positioner>
            <hamur-autocomplete-popup>
              <hamur-autocomplete-list>
                <hamur-autocomplete-item value="apple">Apple</hamur-autocomplete-item>
                <hamur-autocomplete-item value="banana">Banana</hamur-autocomplete-item>
              </hamur-autocomplete-list>
            </hamur-autocomplete-popup>
          </hamur-autocomplete-positioner>
        </hamur-autocomplete-portal>
      </hamur-autocomplete>
    </form>`
  const root = page.querySelector('hamur-autocomplete')! as HTMLElement & {
    value: string
    onItemHighlighted: () => void
    formStateRestoreCallback(state: string, mode: 'restore' | 'autocomplete'): void
  }
  root.value = value
  document.body.append(page)
  await tick()
  return { root, form: page.querySelector('form')!, input: page.querySelector('input')! }
}

describe('Autocomplete form restoration', () => {
  it('updates the form once for an ordinary edit', async () => {
    const { root, form, input } = await mountAutocompleteForm('')
    const edits: unknown[] = []
    root.addEventListener('valuechange', (event) => edits.push((event as CustomEvent).detail.value))
    await userEvent.type(input, 'p')
    await tick()
    expect(root.value).toBe('p')
    expect(entries(form)).toEqual([['fruit', 'p']])
    expect(input).toHaveAttribute('aria-expanded', 'true')
    expect(edits).toEqual(['p'])
  })

  it.each(['', 'insertReplacementText'])('submits inputType="%s" once', async (inputType) => {
    const { root, form, input } = await mountAutocompleteForm('apple')
    const edits: unknown[] = []
    root.addEventListener('valuechange', (event) => edits.push((event as CustomEvent).detail.value))
    expect(input.value).toBe('apple')
    input.value = 'banana'
    input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType }))
    await tick()
    expect(edits).toEqual(['banana'])
    expect(input).toHaveAttribute('aria-expanded', 'false')
    expect(entries(form)).toEqual([['fruit', 'banana']])
    form.reset()
    await tick()
    expect(input.value).toBe('apple')
    expect(entries(form)).toEqual([['fruit', 'apple']])
    expect(edits).toEqual(['banana'])
  })

  it.each(['reset', 'history', 'property', 'same'])(
    'drops an inline suggestion after %s',
    async (action) => {
      const { root, form, input } = await mountAutocompleteForm('a')
      const edits: string[] = []
      root.addEventListener('valuechange', () => edits.push('value'))
      root.onItemHighlighted = () => edits.push('highlight')
      await userEvent.click(input)
      await userEvent.keyboard('{ArrowDown}{ArrowDown}')
      await tick()
      expect(input.value).toBe('apple')
      expect(root.value).toBe('a')
      expect(edits).toContain('highlight')
      edits.length = 0
      if (action === 'reset') form.reset()
      else if (action === 'history') {
        root.value = 'queued'
        root.formStateRestoreCallback('["orange"]', 'restore')
      } else root.value = action === 'same' ? 'a' : 'orange'
      await tick()
      const expected = action === 'same' || action === 'reset' ? 'a' : 'orange'
      expect(root.value).toBe(expected)
      expect(input.value).toBe(expected)
      expect(entries(form)).toEqual([['fruit', expected]])
      expect(edits).toEqual([])
    },
  )
})

describe('Listbox', () => {
  it('reads the value of an item from its attribute and submits it with the form', async () => {
    const page = await mount(`
      <form>
        <hamur-listbox name="fruit" aria-label="Fruit" multiple>
          <hamur-listbox-item value="apple">Apple</hamur-listbox-item>
          <hamur-listbox-item value="banana">Banana</hamur-listbox-item>
        </hamur-listbox>
      </form>`)
    const items = page.querySelectorAll('hamur-listbox-item')
    await userEvent.click(items[0])
    await userEvent.click(items[1])
    await tick()
    expect(items[0]).toHaveAttribute('aria-selected', 'true')
    expect(entries(page.querySelector('form')!)).toEqual([
      ['fruit', 'apple'],
      ['fruit', 'banana'],
    ])
    expect(page.querySelector('input')).toBeNull()
  })
})

describe('Select', () => {
  it.each([
    { name: 'generated', id: '' },
    { name: 'authored', id: 'fruit-control' },
  ])('links Field.Label to the $name trigger id and opens on click', async ({ id }) => {
    const page = await mount(`
      <hamur-field>
        <hamur-field-label><label>Fruit</label></hamur-field-label>
        <hamur-select>
          <hamur-select-trigger><button type="button" id="${id}"></button></hamur-select-trigger>
          <hamur-select-portal>
            <hamur-select-positioner>
              <hamur-select-popup>
                <hamur-select-item value="apple">Apple</hamur-select-item>
              </hamur-select-popup>
            </hamur-select-positioner>
          </hamur-select-portal>
        </hamur-select>
      </hamur-field>`)
    const label = page.querySelector('label')!
    const trigger = page.querySelector('button')!
    expect(trigger.id).not.toBe('')
    expect(trigger.id).toBe(id || label.htmlFor)
    expect(label.control).toBe(trigger)
    expect(trigger).toHaveAttribute('aria-labelledby', label.id)
    await userEvent.click(label)
    await tick()
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    expect(document.querySelector('[role="listbox"]')).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await tick()
    expect(trigger).toHaveFocus()
  })

  it('keeps Field.Label linked after changing and removing the native trigger id', async () => {
    const page = await mount(`
      <hamur-field>
        <hamur-field-label><label>Fruit</label></hamur-field-label>
        <hamur-select>
          <hamur-select-trigger><button type="button" id="first"></button></hamur-select-trigger>
        </hamur-select>
      </hamur-field>`)
    const label = page.querySelector('label')!
    const trigger = page.querySelector('button')!
    expect(label.htmlFor).toBe('first')
    trigger.id = 'updated'
    await tick()
    expect(label.htmlFor).toBe('updated')
    trigger.id = '   '
    await tick()
    expect(trigger.id.trim()).not.toBe('')
    expect(label.control).toBe(trigger)
    trigger.removeAttribute('id')
    await tick()
    expect(label.control).toBe(trigger)
    trigger.removeAttribute('id')
    await tick()
    expect(label.control).toBe(trigger)
  })

  it('keeps the root id distinct from the generated trigger id', async () => {
    const page = await mount(`
      <hamur-select id="fruit">
        <hamur-select-label>Fruit</hamur-select-label>
        <hamur-select-trigger><button type="button"></button></hamur-select-trigger>
      </hamur-select>`)
    const root = page.querySelector('hamur-select')!
    const trigger = page.querySelector('button')!
    expect(root.id).toBe('fruit')
    expect(trigger.id).not.toBe('')
    expect(document.getElementById(trigger.id)).toBe(trigger)
    root.id = 'updated'
    await tick()
    expect(document.getElementById(trigger.id)).toBe(trigger)
    await userEvent.click(page.querySelector('hamur-select-label')!)
    expect(trigger).toHaveFocus()
  })

  it('tracks a renamed or removed Label and focuses its trigger without opening', async () => {
    const page = await mount(`
      <hamur-select>
        <hamur-select-label id="first">Fruit</hamur-select-label>
        <hamur-select-trigger><button type="button"></button></hamur-select-trigger>
      </hamur-select>`)
    const label = page.querySelector('hamur-select-label')!
    const trigger = page.querySelector('button')!
    expect(trigger).toHaveAttribute('aria-labelledby', 'first')
    label.id = 'second'
    await tick()
    expect(trigger).toHaveAttribute('aria-labelledby', 'second')
    label.removeAttribute('id')
    await tick()
    expect(label.id).not.toBe('')
    expect(trigger).toHaveAttribute('aria-labelledby', label.id)
    await userEvent.click(label)
    expect(trigger).toHaveFocus()
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    label.remove()
    await tick()
    expect(trigger).not.toHaveAttribute('aria-labelledby')
  })

  it('keeps following a Label after upgrading a blank reference from server markup', async () => {
    const server = commands as unknown as {
      renderFragment(html: string, entries: string[]): Promise<string>
    }
    const page = await mount(
      await server.renderFragment(
        `<hamur-select>
          <hamur-select-label id="first">Fruit</hamur-select-label>
          <hamur-select-trigger><button type="button" aria-labelledby="   "></button></hamur-select-trigger>
        </hamur-select>`,
        ['select'],
      ),
    )
    const label = page.querySelector('hamur-select-label')!
    const trigger = page.querySelector('button')!
    expect(trigger).toHaveAttribute('aria-labelledby', 'first')
    label.id = '   '
    await tick()
    expect(label.id.trim()).not.toBe('')
    expect(trigger).toHaveAttribute('aria-labelledby', label.id)
  })

  it('restores the current Label after an authored reference is cleared', async () => {
    const page = await mount(`
      <div id="heading">Choose a fruit</div>
      <hamur-select>
        <hamur-select-label id="fruit">Fruit</hamur-select-label>
        <hamur-select-trigger><button type="button" aria-labelledby="heading"></button></hamur-select-trigger>
      </hamur-select>`)
    const trigger = page.querySelector('button')!
    expect(trigger).toHaveAttribute('aria-labelledby', 'heading')
    trigger.setAttribute('aria-labelledby', '   ')
    await tick()
    expect(trigger).toHaveAttribute('aria-labelledby', 'fruit')
    trigger.setAttribute('aria-labelledby', '   ')
    await tick()
    expect(trigger).toHaveAttribute('aria-labelledby', 'fruit')
    trigger.setAttribute('aria-labelledby', 'heading')
    page.querySelector('hamur-select-label')!.id = 'updated'
    await tick()
    expect(trigger).toHaveAttribute('aria-labelledby', 'heading')
    trigger.removeAttribute('aria-labelledby')
    await tick()
    expect(trigger).toHaveAttribute('aria-labelledby', 'updated')
  })

  it('shows the label of the selected item and submits its value under the name', async () => {
    const page = await mount(`
      <form>
        <hamur-select name="apple" default-open>
          <hamur-select-trigger><button type="button"><hamur-select-value placeholder="Pick"></hamur-select-value></button></hamur-select-trigger>
          <hamur-select-portal>
            <hamur-select-positioner>
              <hamur-select-popup>
                <hamur-select-list>
                  <hamur-select-item value="gala"><hamur-select-item-text>Gala</hamur-select-item-text></hamur-select-item>
                  <hamur-select-item value="fuji"><hamur-select-item-text>Fuji</hamur-select-item-text></hamur-select-item>
                </hamur-select-list>
              </hamur-select-popup>
            </hamur-select-positioner>
          </hamur-select-portal>
        </hamur-select>
      </form>`)
    const root = page.querySelector('hamur-select') as unknown as HTMLElement & { items: unknown }
    root.items = [
      { value: 'gala', label: 'Gala' },
      { value: 'fuji', label: 'Fuji' },
    ]
    await tick()
    expect(page.querySelector('hamur-select-value')).toHaveTextContent('Pick')
    await userEvent.click(document.querySelector('hamur-select-item[value=fuji]')!)
    await tick()
    expect(page.querySelector('hamur-select-value')).toHaveTextContent('Fuji')
    expect(entries(page.querySelector('form')!)).toEqual([['apple', 'fuji']])
  })
})

// Simulate the browser callback. A form-associated custom element has no hidden input to fill.
async function mountSelectForm({ attributes = '', empty = false, field = false } = {}) {
  const items = empty
    ? ''
    : `<hamur-select-item value="a">Apple</hamur-select-item>
       <hamur-select-item value="b">Banana</hamur-select-item>
       <hamur-select-item value="d" disabled>Date</hamur-select-item>
       <hamur-select-item value="123">Cherry</hamur-select-item>`
  const page = await mount(`
    <form>
      ${field ? '<hamur-field validation-mode="onChange">' : ''}
      <hamur-select name="fruit" ${attributes}>
        <hamur-select-trigger><button type="button"></button></hamur-select-trigger>
        <hamur-select-portal>
          <hamur-select-positioner>
            <hamur-select-popup>
              ${items}
            </hamur-select-popup>
          </hamur-select-positioner>
        </hamur-select-portal>
      </hamur-select>
      ${field ? '</hamur-field>' : ''}
    </form>`)
  const root = page.querySelector('hamur-select')! as HTMLElement & {
    value: unknown
    formStateRestoreCallback(state: string, mode: 'restore' | 'autocomplete'): void
  }
  const form = page.querySelector('form')!
  return { root, form }
}

describe('Select form restoration', () => {
  it('marks a field dirty only for accepted autocomplete changes', async () => {
    const { root, form } = await mountSelectForm({ field: true })
    const trigger = root.querySelector('button')!
    expect(trigger).not.toHaveAttribute('data-dirty')
    const validated: unknown[] = []
    const field = form.querySelector('hamur-field')!
    Object.assign(field, {
      validate: (value: unknown) => {
        validated.push(value)
        return null
      },
    })
    await tick()
    validated.length = 0
    const values: string[] = []
    root.addEventListener('valuechange', (event) => {
      const { value, details } = (event as CustomEvent).detail
      values.push(value)
      if (value === 'a') details.cancel()
    })
    root.formStateRestoreCallback('apple', 'autocomplete')
    await tick()
    expect(values).toEqual(['a'])
    expect(validated).toEqual([])
    expect(entries(form)).toEqual([['fruit', '']])
    expect(trigger).not.toHaveAttribute('data-dirty')
    root.formStateRestoreCallback('banana', 'autocomplete')
    await tick()
    expect(values).toEqual(['a', 'b'])
    expect(validated.at(-1)).toBe('b')
    expect(entries(form)).toEqual([['fruit', 'b']])
    expect(trigger).toHaveAttribute('data-dirty')
  })

  it('matches autocomplete labels and numeric strings before opening the popup', async () => {
    const { root, form } = await mountSelectForm()
    root.formStateRestoreCallback('banana', 'autocomplete')
    await tick()
    expect(entries(form)).toEqual([['fruit', 'b']])
    root.formStateRestoreCallback('123', 'autocomplete')
    await tick()
    expect(entries(form)).toEqual([['fruit', '123']])
    root.formStateRestoreCallback('null', 'autocomplete')
    await tick()
    expect(entries(form)).toEqual([['fruit', '123']])
    expect(root.querySelector('button')).toHaveAttribute('aria-expanded', 'false')
  })

  it('ignores a disabled autofill match while accepting an enabled match', async () => {
    const { root, form } = await mountSelectForm()
    root.formStateRestoreCallback('banana', 'autocomplete')
    await tick()
    expect(entries(form)).toEqual([['fruit', 'b']])
    expect(document.querySelector('hamur-select-item[value=d]')).toHaveAttribute('data-disabled')
    root.formStateRestoreCallback('date', 'autocomplete')
    await tick()
    expect(entries(form)).toEqual([['fruit', 'b']])
  })

  it('drops pending autocomplete if the select becomes read-only before its items mount', async () => {
    const { root, form } = await mountSelectForm({ empty: true })
    root.formStateRestoreCallback('banana', 'autocomplete')
    await tick()
    root.setAttribute('read-only', '')
    await tick()
    expect(root.querySelector('button')).toHaveAttribute('aria-readonly', 'true')
    document.querySelector('hamur-select-popup')!.innerHTML =
      '<hamur-select-item value="b">Banana</hamur-select-item>'
    await tick()
    expect(entries(form)).toEqual([['fruit', '']])
    root.removeAttribute('read-only')
    await tick()
    root.formStateRestoreCallback('banana', 'autocomplete')
    await tick()
    expect(entries(form)).toEqual([['fruit', 'b']])
  })

  it.each(['reset', 'restore', 'write'])(
    'discards pending autocomplete after a form %s',
    async (action) => {
      const { root, form } = await mountSelectForm({ empty: true })
      if (action === 'restore') {
        root.formStateRestoreCallback('["a"]', 'restore')
        await tick()
        expect(entries(form)).toEqual([['fruit', 'a']])
      }
      root.formStateRestoreCallback('banana', 'autocomplete')
      await tick()
      if (action === 'reset') form.reset()
      else if (action === 'write') root.value = 'a'
      else root.formStateRestoreCallback('["a"]', 'restore')
      await tick()
      const expected = action === 'reset' ? '' : 'a'
      expect(entries(form)).toEqual([['fruit', expected]])
      document.querySelector('hamur-select-popup')!.innerHTML =
        '<hamur-select-item value="a">Apple</hamur-select-item><hamur-select-item value="b">Banana</hamur-select-item>'
      await tick()
      expect(entries(form)).toEqual([['fruit', expected]])
    },
  )

  it('ignores malformed restores without losing the restored value', async () => {
    const { root, form } = await mountSelectForm()
    root.formStateRestoreCallback('["a"]', 'restore')
    await tick()
    expect(entries(form)).toEqual([['fruit', 'a']])
    for (const state of ['null', '123', '{}', '[]', '["b", false]', 'broken']) {
      root.formStateRestoreCallback(state, 'restore')
    }
    await tick()
    expect(entries(form)).toEqual([['fruit', 'a']])
  })

  it.each(['disabled', 'read-only', 'multiple'])('ignores autocomplete when %s', async (attr) => {
    const { root } = await mountSelectForm({ attributes: attr })
    const previous = root.value
    root.formStateRestoreCallback('banana', 'autocomplete')
    await tick()
    expect(root.value).toEqual(previous)
  })
})

describe('Select indicators', () => {
  it('shows the indicator of the selected item alone and follows the selection', async () => {
    await mount(`
      <hamur-select default-open>
        <hamur-select-trigger><button type="button"><hamur-select-value></hamur-select-value></button></hamur-select-trigger>
        <hamur-select-portal>
          <hamur-select-positioner>
            <hamur-select-popup>
              <hamur-select-list>
                <hamur-select-item value="gala"><hamur-select-item-indicator>*</hamur-select-item-indicator>Gala</hamur-select-item>
                <hamur-select-item value="fuji"><hamur-select-item-indicator>*</hamur-select-item-indicator>Fuji</hamur-select-item>
                <hamur-select-item value="honeycrisp"><hamur-select-item-indicator>*</hamur-select-item-indicator>Honeycrisp</hamur-select-item>
              </hamur-select-list>
            </hamur-select-popup>
          </hamur-select-positioner>
        </hamur-select-portal>
      </hamur-select>`)
    await tick()
    const shown = () =>
      [...document.querySelectorAll('hamur-select-item-indicator')].map(
        (indicator) => !indicator.hasAttribute('hidden'),
      )
    expect(shown()).toEqual([false, false, false])
    await userEvent.click(document.querySelector('hamur-select-item[value=gala]')!)
    await tick()
    await tick()
    expect(shown()).toEqual([true, false, false])
    const trigger = document.querySelector('button')!
    trigger.focus()
    await userEvent.keyboard('h')
    await tick()
    await tick()
    const states = [...document.querySelectorAll('hamur-select-item-indicator')].map(
      (indicator) =>
        `${indicator.hasAttribute('hidden') ? 'H' : '-'}${indicator.hasAttribute('data-ending-style') ? 'E' : ''}`,
    )
    expect(states).toEqual(['H', 'H', '-'])
  })
})

describe('Select focus leaving the list', () => {
  it('keeps the highlighted item tabbable until the microtask after focus left the list', async () => {
    await mount(`
      <button type="button" class="outside">Outside</button>
      <hamur-select>
        <hamur-select-trigger><button type="button"><hamur-select-value></hamur-select-value></button></hamur-select-trigger>
        <hamur-select-portal>
          <hamur-select-positioner>
            <hamur-select-popup>
              <hamur-select-list>
                <hamur-select-item value="gala">Gala</hamur-select-item>
                <hamur-select-item value="fuji">Fuji</hamur-select-item>
              </hamur-select-list>
            </hamur-select-popup>
          </hamur-select-positioner>
        </hamur-select-portal>
      </hamur-select>`)
    document.querySelector<HTMLElement>('hamur-select-trigger button')!.focus()
    await userEvent.keyboard('{ArrowDown}')
    await tick()
    await tick()
    const item = document.querySelector('hamur-select-item[value=gala]')!
    expect(document.activeElement).toBe(item)
    expect(item).toHaveAttribute('tabindex', '0')
    document.querySelector<HTMLElement>('.outside')!.focus()
    const tabIndexInTheSameTask = item.getAttribute('tabindex')
    await tick()
    expect(tabIndexInTheSameTask).toBe('0')
    expect(item).toHaveAttribute('tabindex', '-1')
  })
})

describe('Select built with the DOM', () => {
  it('shows the indicator of the selected item alone when the items are made before they connect', async () => {
    const make = (tag: string, ...children: (Node | string)[]) => {
      const element = document.createElement(tag)
      element.append(...children)
      return element
    }
    const item = (value: string) => {
      const element = make(
        'hamur-select-item',
        make('hamur-select-item-indicator', '*'),
        make('hamur-select-item-text', value),
      ) as HTMLElement & { value: unknown }
      element.value = value
      return element
    }
    const root = make(
      'hamur-select',
      make('hamur-select-trigger', make('button')),
      make(
        'hamur-select-portal',
        make(
          'hamur-select-positioner',
          make(
            'hamur-select-popup',
            make('hamur-select-list', item('gala'), item('fuji'), item('pea')),
          ),
        ),
      ),
    ) as HTMLElement & { items: unknown }
    root.items = [
      { value: 'gala', label: 'gala' },
      { value: 'fuji', label: 'fuji' },
      { value: 'pea', label: 'pea' },
    ]
    document.body.append(root)
    await tick()
    const states = () =>
      [...document.querySelectorAll('hamur-select-item-indicator')].map(
        (indicator) =>
          `${indicator.hasAttribute('hidden') ? 'H' : '-'}${indicator.hasAttribute('data-ending-style') ? 'E' : ''}`,
      )
    const trigger = document.querySelector('button')!
    await userEvent.click(trigger)
    await tick()
    expect(states()).toEqual(['H', 'H', 'H'])
    await userEvent.click(document.querySelector('hamur-select-item:nth-child(2)')!)
    await tick()
    await tick()
    trigger.focus()
    await userEvent.keyboard('p')
    await tick()
    await tick()
    await userEvent.click(trigger)
    await tick()
    expect(states()).toEqual(['H', 'H', '-'])
  })
})

describe('Combobox in a popup', () => {
  it('highlights the selected item when it opens again after a selection made with the keyboard', async () => {
    const names = ['Apple', 'Banana', 'Carrot', 'Leek']
    const rows = names
      .map((name) => `<hamur-combobox-item value="${name}">${name}</hamur-combobox-item>`)
      .join('')
    await mount(`
      <hamur-combobox>
        <hamur-combobox-trigger><button type="button">open</button></hamur-combobox-trigger>
        <hamur-combobox-portal>
          <hamur-combobox-positioner>
            <hamur-combobox-popup>
              <hamur-combobox-input><input aria-label="Search" /></hamur-combobox-input>
              <hamur-combobox-list>${rows}</hamur-combobox-list>
            </hamur-combobox-popup>
          </hamur-combobox-positioner>
        </hamur-combobox-portal>
      </hamur-combobox>`)
    const root = document.querySelector('hamur-combobox') as unknown as HTMLElement & {
      items: unknown
    }
    root.items = names
    await tick()
    const trigger = document.querySelector('button')!
    trigger.focus()
    await userEvent.keyboard('{Enter}')
    await tick()
    await userEvent.keyboard('ca')
    await tick()
    await userEvent.keyboard('{ArrowDown}')
    await userEvent.keyboard('{Enter}')
    await tick()
    await tick()
    trigger.focus()
    await userEvent.keyboard('{Enter}')
    await tick()
    await tick()
    expect(document.querySelector('hamur-combobox-item[data-highlighted]')).toHaveTextContent(
      'Carrot',
    )
  })
})

describe('Combobox', () => {
  it('takes the items the filter leaves out of the list and puts them back', async () => {
    const page = await mount(`
      <hamur-combobox default-open>
        <hamur-combobox-input><input aria-label="Fruit" /></hamur-combobox-input>
        <hamur-combobox-portal>
          <hamur-combobox-positioner>
            <hamur-combobox-popup>
              <hamur-combobox-list>
                <hamur-combobox-item value="Apple">Apple</hamur-combobox-item>
                <hamur-combobox-item value="Banana">Banana</hamur-combobox-item>
                <hamur-combobox-item value="Cherry">Cherry</hamur-combobox-item>
              </hamur-combobox-list>
            </hamur-combobox-popup>
          </hamur-combobox-positioner>
        </hamur-combobox-portal>
      </hamur-combobox>`)
    const root = page.querySelector('hamur-combobox') as unknown as HTMLElement & { items: unknown }
    root.items = ['Apple', 'Banana', 'Cherry']
    await tick()
    const shown = () =>
      [...document.querySelectorAll('hamur-combobox-item')].map((item) => item.textContent)
    expect(shown()).toEqual(['Apple', 'Banana', 'Cherry'])
    const input = page.querySelector('input')!
    await userEvent.click(input)
    await userEvent.keyboard('an')
    await tick()
    expect(shown()).toEqual(['Banana'])
    await userEvent.clear(input)
    await tick()
    expect(shown()).toEqual(['Apple', 'Banana', 'Cherry'])
  })
})

async function mountComboboxForm(attributes = '', delayed = false) {
  const page = await mount(`
    <form>
      <hamur-combobox name="fruit" ${attributes}>
        <hamur-combobox-input><input aria-label="Fruit" /></hamur-combobox-input>
        <hamur-combobox-portal>
          <hamur-combobox-positioner>
            <hamur-combobox-popup>
              <hamur-combobox-list>
                ${delayed ? '' : '<hamur-combobox-item value="b">Banana</hamur-combobox-item>'}
              </hamur-combobox-list>
            </hamur-combobox-popup>
          </hamur-combobox-positioner>
        </hamur-combobox-portal>
      </hamur-combobox>
    </form>`)
  const root = page.querySelector('hamur-combobox')! as HTMLElement & {
    items: string[]
    isItemDisabled: (value: string, index: number) => boolean
    formStateRestoreCallback(state: string, mode: 'restore' | 'autocomplete'): void
  }
  return { root, form: page.querySelector('form')!, input: page.querySelector('input')! }
}

describe('Combobox form restoration', () => {
  it.each([false, true])('matches a label while closed, items=%s', async (items) => {
    const { root, form, input } = await mountComboboxForm()
    if (items) {
      root.items = ['b']
      await tick()
    }
    expect(entries(form)).toEqual([['fruit', '']])
    root.formStateRestoreCallback('banana', 'autocomplete')
    await tick()
    expect(entries(form)).toEqual([['fruit', 'b']])
    expect(input.value).toBe('b')
    expect(input).toHaveAttribute('aria-expanded', 'false')
  })

  it.each(['disabled', 'read-only', 'multiple'])('ignores autocomplete when %s', async (attr) => {
    const { root, form } = await mountComboboxForm(attr)
    const previous = entries(form)
    root.formStateRestoreCallback('banana', 'autocomplete')
    await tick()
    expect(entries(form)).toEqual(previous)
  })

  it('skips an item disabled in markup when matching its rendered label', async () => {
    const { root, form } = await mountComboboxForm('', true)
    root.formStateRestoreCallback('banana', 'autocomplete')
    await tick()
    document.querySelector('hamur-combobox-list')!.innerHTML =
      '<hamur-combobox-item disabled value="b">Banana</hamur-combobox-item>'
    await tick()
    expect(document.querySelector('hamur-combobox-item')).toHaveAttribute('aria-disabled', 'true')
    expect(entries(form)).toEqual([['fruit', '']])
  })

  it('checks a filtered match against its index in the filtered items', async () => {
    const { root, form, input } = await mountComboboxForm()
    root.items = ['apple', 'banana', 'berry']
    root.isItemDisabled = (value, index) => value === 'banana' && index === 0
    await tick()
    await userEvent.type(input, 'b')
    root.formStateRestoreCallback('banana', 'autocomplete')
    await tick()
    expect(entries(form)).toEqual([['fruit', '']])
    root.formStateRestoreCallback('berry', 'autocomplete')
    await tick()
    expect(entries(form)).toEqual([['fruit', 'berry']])
  })

  it('matches serialized items without forcing the closed list to mount', async () => {
    const { root, form } = await mountComboboxForm()
    root.items = ['b']
    await tick()
    expect(document.querySelector('hamur-combobox-list')).toBeNull()
    root.formStateRestoreCallback('b', 'autocomplete')
    await tick()
    expect(entries(form)).toEqual([['fruit', 'b']])
    expect(document.querySelector('hamur-combobox-list')).toBeNull()
  })

  it('matches values that arrive through items after autocomplete', async () => {
    const { root, form } = await mountComboboxForm('', true)
    root.items = []
    await tick()
    root.formStateRestoreCallback('banana', 'autocomplete')
    await tick()
    expect(entries(form)).toEqual([['fruit', '']])
    root.items = ['apple', 'banana']
    await tick()
    expect(entries(form)).toEqual([['fruit', 'banana']])
  })

  it('keeps a newer query when autocomplete is waiting for items', async () => {
    const { root, form, input } = await mountComboboxForm('', true)
    root.formStateRestoreCallback('banana', 'autocomplete')
    await tick()
    await userEvent.type(input, 'ba')
    expect(input.value).toBe('ba')
    document.querySelector('hamur-combobox-list')!.innerHTML =
      '<hamur-combobox-item value="b">Banana</hamur-combobox-item>'
    await tick()
    expect(input.value).toBe('ba')
    expect(entries(form)).toEqual([['fruit', '']])
  })

  it.each(['mount', 'reset', 'restore'])('handles delayed items after %s', async (action) => {
    const { root, form } = await mountComboboxForm('', true)
    if (action === 'restore') {
      root.formStateRestoreCallback('["a","a"]', 'restore')
      await tick()
    }
    root.formStateRestoreCallback('banana', 'autocomplete')
    await tick()
    if (action === 'reset') form.reset()
    if (action === 'restore') root.formStateRestoreCallback('["a","a"]', 'restore')
    await tick()
    expect(entries(form)).toEqual([['fruit', action === 'restore' ? 'a' : '']])
    document.querySelector('hamur-combobox-list')!.innerHTML =
      '<hamur-combobox-item value="a">Apple</hamur-combobox-item><hamur-combobox-item value="b">Banana</hamur-combobox-item>'
    await tick()
    const expected = action === 'mount' ? 'b' : action === 'reset' ? '' : 'a'
    expect(entries(form)).toEqual([['fruit', expected]])
  })
})
