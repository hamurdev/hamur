// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { loadKernel } from '../../ui-core/test/primitive/kernel'
import { createListboxEngine } from '../src/listbox-engine'
import type { ListboxEngineParams } from '../src/listbox-engine'

const cleanups: Array<() => void> = []

afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup())
  document.body.innerHTML = ''
})

const ITEMS = Array.from({ length: 1000 }, (_, index) => `item ${index}`)

function params(overrides: Partial<ListboxEngineParams> = {}) {
  let value: unknown = null
  const base: ListboxEngineParams = {
    multiple: false,
    readOnly: false,
    disabled: false,
    orientation: 'vertical',
    loopFocus: true,
    direction: 'ltr',
    isItemEqualToValue: Object.is,
    getValue: () => value,
    commit: vi.fn((next: unknown) => {
      value = next
    }),
    ...overrides,
  }
  return base
}

const key = (target: EventTarget, name: string, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', {
    key: name,
    bubbles: true,
    cancelable: true,
    ...init,
  })
  Object.defineProperty(event, 'target', { value: target })
  return event
}

/** Mounts the rows `from` to `from + count` of `ITEMS` and registers them, as a virtualizer does. */
function mountWindow(
  root: HTMLElement,
  engine: ReturnType<typeof createListboxEngine>,
  from: number,
  count: number,
) {
  root.replaceChildren()
  const releases: Array<() => void> = []
  for (let index = from; index < from + count; index += 1) {
    const row = document.createElement('div')
    row.tabIndex = -1
    row.textContent = ITEMS[index]
    root.append(row)
    releases.push(engine.registerItem(row, () => ({ value: ITEMS[index], disabled: false, index })))
  }
  return () => releases.forEach((release) => release())
}

describe('createListboxEngine', () => {
  it('highlights and selects item 900 of 1,000 with 20 mounted (virtual focus)', () => {
    const root = document.createElement('div')
    document.body.append(root)
    const onItemHighlighted = vi.fn()
    const onHighlightChange = vi.fn()
    const p = params({
      focus: 'virtual',
      items: ITEMS,
      virtualized: true,
      onItemHighlighted,
      onHighlightChange,
    })
    const engine = createListboxEngine(() => p)
    cleanups.push(mountWindow(root, engine, 0, 20), () => engine.dispose())
    expect(root.children).toHaveLength(20)

    root.tabIndex = 0
    root.focus()
    engine.highlight(899)
    engine.onKeyDown(key(root, 'ArrowDown'))
    expect(engine.highlightedIndex).toBe(900)
    expect(onItemHighlighted).toHaveBeenLastCalledWith(
      'item 900',
      expect.objectContaining({ reason: 'keyboard', index: 900 }),
    )
    expect(onHighlightChange).toHaveBeenLastCalledWith('item 900')
    expect(engine.highlightedElement).toBe(null)

    const release = mountWindow(root, engine, 890, 20)
    const row = root.children[10]
    expect(engine.highlightedElement).toBe(row)
    release()
    root.replaceChildren()
    expect(engine.highlightedElement).toBeNull()
    cleanups.push(mountWindow(root, engine, 900, 20))
    expect(engine.highlightedElement).toBe(root.firstElementChild)
    expect(engine.highlightedElement).not.toBe(row)
    expect(onHighlightChange).toHaveBeenCalledTimes(2)
    expect(document.activeElement).toBe(root)

    engine.onKeyDown(key(root, 'Enter'))
    expect(p.commit).toHaveBeenCalledTimes(1)
    expect(p.getValue()).toBe('item 900')
  })

  it.each([
    { name: 'filtered out', next: ['a'] },
    { name: 'replaced at the same index', next: ['a', 'c'] },
  ])('does not commit a virtual highlight that was $name', ({ next }) => {
    const input = document.createElement('input')
    const onHighlightChange = vi.fn()
    const p = params({ focus: 'virtual', items: ['a', 'b'], virtualized: true, onHighlightChange })
    const engine = createListboxEngine(() => p)
    cleanups.push(() => engine.dispose())
    engine.highlight(1)
    expect(onHighlightChange).toHaveBeenLastCalledWith('b')

    p.items = next
    const enter = key(input, 'Enter')
    engine.onKeyDown(enter)
    expect(p.commit).not.toHaveBeenCalled()
    expect(enter.defaultPrevented).toBe(false)
    expect(engine.highlightedIndex).toBe(-1)
    expect(onHighlightChange).toHaveBeenLastCalledWith(null)

    engine.highlight(0)
    engine.onKeyDown(key(input, 'Enter'))
    expect(p.getValue()).toBe('a')
  })

  it('commits the current equivalent item after reordering virtual data', () => {
    const input = document.createElement('input')
    const p = params({
      focus: 'virtual',
      items: [{ id: 1 }, { id: 2 }],
      virtualized: true,
      isItemEqualToValue: (a, b) => a.id === b.id,
    })
    const engine = createListboxEngine(() => p)
    cleanups.push(() => engine.dispose())
    engine.highlight(1)
    expect(engine.highlightedIndex).toBe(1)

    const current = { id: 2 }
    p.items = [current, { id: 1 }]
    engine.onKeyDown(key(input, 'Enter'))
    expect(p.getValue()).toBe(current)
    expect(engine.highlightedIndex).toBe(0)
  })

  it('focuses item 900 once the app scrolls it into the mounted window (real focus)', async () => {
    const root = document.createElement('div')
    document.body.append(root)
    let release = () => {}
    let start = 0
    const p = params({
      navigate: true,
      items: ITEMS,
      virtualized: true,
      onItemHighlighted: (_, details) => {
        if (details.index >= start && details.index < start + 20) return
        release()
        start = details.index - 10
        release = mountWindow(root, engine, start, 20)
      },
    })
    const engine = createListboxEngine(() => p)
    release = mountWindow(root, engine, 0, 20)
    cleanups.push(
      () => release(),
      () => engine.dispose(),
    )
    const first = root.children[0] as HTMLElement
    first.focus()
    engine.onItemFocus(first)

    engine.highlight(901)
    await new Promise((resolve) => setTimeout(resolve, 0))
    const target = document.activeElement as HTMLElement
    expect(target.textContent).toBe('item 901')
    engine.onItemFocus(target)
    engine.onKeyDown(key(target, 'ArrowUp'))
    const focused = document.activeElement as HTMLElement
    expect(focused.textContent).toBe('item 900')
    engine.onItemFocus(focused)
    expect(engine.highlightedIndex).toBe(900)
    expect(root.children).toHaveLength(20)
    engine.onKeyDown(key(focused, ' '))
    expect(p.getValue()).toBe('item 900')
  })

  it('sorts parts registered in any order into document order when it navigates', () => {
    const root = document.createElement('div')
    document.body.append(root)
    const rows = ['apple', 'banana', 'cherry'].map((label) => {
      const row = document.createElement('div')
      row.tabIndex = -1
      row.textContent = label
      root.append(row)
      return row
    })
    const p = params({ navigate: true })
    const engine = createListboxEngine(() => p)
    for (const index of [2, 0, 1]) {
      cleanups.push(
        engine.registerItem(rows[index], () => ({
          value: rows[index].textContent,
          disabled: false,
        })),
      )
    }
    rows[0].focus()
    engine.onItemFocus(rows[0])
    engine.onKeyDown(key(rows[0], 'ArrowDown'))
    expect(document.activeElement).toBe(rows[1])
    engine.onItemFocus(rows[1])
    expect(engine.highlightedIndex).toBe(1)
    engine.onKeyDown(key(rows[1], 'c'))
    expect(document.activeElement).toBe(rows[2])
  })

  it('compares no document positions on a key once the order is known', () => {
    const root = document.createElement('div')
    document.body.append(root)
    const p = params({ navigate: true })
    const engine = createListboxEngine(() => p)
    const rows = Array.from({ length: 50 }, (_, index) => {
      const row = document.createElement('div')
      row.tabIndex = -1
      row.textContent = `row ${index}`
      root.append(row)
      cleanups.push(engine.registerItem(row, () => ({ value: index, disabled: false })))
      return row
    })
    rows[0].focus()
    engine.onItemFocus(rows[0])
    engine.onKeyDown(key(rows[0], 'ArrowDown'))
    expect(document.activeElement).toBe(rows[1])
    const compare = vi.spyOn(Node.prototype, 'compareDocumentPosition')
    for (let index = 1; index < 4; index += 1) {
      engine.onItemFocus(rows[index])
      engine.onKeyDown(key(rows[index], 'ArrowDown'))
      expect(document.activeElement).toBe(rows[index + 1])
    }
    expect(compare).not.toHaveBeenCalled()
    compare.mockRestore()
  })

  it.each([
    { name: 'an item moved in its group, at once', settle: false, group: false },
    { name: 'an item moved in its group, after the observer ran', settle: true, group: false },
    { name: 'a group moved before another, at once', settle: false, group: true },
    { name: 'a group moved before another, after the observer ran', settle: true, group: true },
  ])('keeps document order after $name', async ({ settle, group }) => {
    const root = document.createElement('div')
    document.body.append(root)
    const groups = [document.createElement('div'), document.createElement('div')]
    root.append(...groups)
    const p = params({ navigate: true, loopFocus: false })
    const engine = createListboxEngine(() => p)
    const rows = ['a', 'b', 'c', 'd'].map((label, index) => {
      const row = document.createElement('div')
      row.tabIndex = -1
      row.textContent = label
      groups[index < 2 ? 0 : 1].append(row)
      cleanups.push(engine.registerItem(row, () => ({ value: label, disabled: false })))
      return row
    })
    expect(engine.getOrderedItems().map((item) => item.element)).toEqual(rows)
    if (group) {
      root.insertBefore(groups[1], groups[0])
    } else {
      groups[0].insertBefore(rows[1], rows[0])
    }
    if (settle) {
      await Promise.resolve()
    }
    const expected = group
      ? [rows[2], rows[3], rows[0], rows[1]]
      : [rows[1], rows[0], rows[2], rows[3]]
    rows[0].focus()
    engine.onItemFocus(rows[0])
    engine.onKeyDown(key(rows[0], group ? 'ArrowUp' : 'ArrowDown'))
    expect(document.activeElement).toBe(group ? rows[3] : rows[2])
    expect(engine.getOrderedItems().map((item) => item.element)).toEqual(expected)
  })

  it('requires a new highlight before Enter can select a recycled row', () => {
    const input = document.createElement('input')
    const row = document.createElement('div')
    document.body.append(input, row)
    const p = params({ focus: 'virtual' })
    const engine = createListboxEngine(() => p)
    let value = 'a'
    cleanups.push(
      engine.registerItem(row, () => ({ value, disabled: false })),
      () => engine.dispose(),
    )
    input.focus()
    engine.highlight(0)
    expect(engine.highlightedElement).toBe(row)

    value = 'b'
    engine.onKeyDown(key(input, 'Enter'))
    expect(p.commit).not.toHaveBeenCalled()
    expect(engine.highlightedIndex).toBe(-1)
    expect(document.activeElement).toBe(input)

    engine.highlight(0)
    engine.onKeyDown(key(input, 'Enter'))
    expect(p.getValue()).toBe('b')
  })

  it('clears a removed virtual highlight without selecting its successor on Enter', async () => {
    const input = document.createElement('input')
    const root = document.createElement('div')
    document.body.append(input, root)
    const onHighlightChange = vi.fn()
    const onHighlightCause = vi.fn()
    const p = params({ focus: 'virtual', onHighlightChange, onHighlightCause })
    const engine = createListboxEngine(() => p)
    const rows = ['A', 'B', 'C'].map((value) => {
      const row = document.createElement('div')
      row.textContent = value
      root.append(row)
      const release = engine.registerItem(row, () => ({ value, disabled: false }))
      cleanups.push(release)
      return { row, release }
    })
    cleanups.push(() => engine.dispose())
    input.focus()
    engine.highlight(1)
    expect(engine.highlightedElement).toBe(rows[1].row)
    expect(onHighlightChange).toHaveBeenLastCalledWith('B')

    rows[1].release()
    rows[1].row.remove()
    expect(engine.highlightedIndex).toBe(-1)
    expect(engine.highlightedElement).toBeNull()
    await Promise.resolve()
    expect(onHighlightChange).toHaveBeenCalledTimes(2)
    expect(onHighlightChange).toHaveBeenLastCalledWith(null)
    expect(onHighlightCause).toHaveBeenLastCalledWith(null, { reason: 'none', event: undefined })

    const enter = key(input, 'Enter')
    engine.onKeyDown(enter)
    expect(enter.defaultPrevented).toBe(false)
    expect(p.commit).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(input)
    expect(onHighlightChange).toHaveBeenCalledTimes(2)
  })

  it('preserves the virtual highlight when its data row unmounts', () => {
    const root = document.createElement('div')
    document.body.append(root)
    const onHighlightChange = vi.fn()
    const p = params({ focus: 'virtual', items: ITEMS, virtualized: true, onHighlightChange })
    const engine = createListboxEngine(() => p)
    const release = mountWindow(root, engine, 0, 3)
    cleanups.push(release, () => engine.dispose())
    engine.highlight(1)
    expect(engine.highlightedElement).toBe(root.children[1])

    release()
    root.replaceChildren()
    expect(engine.highlightedElement).toBeNull()
    expect(engine.highlightedIndex).toBe(1)
    expect(onHighlightChange).toHaveBeenCalledTimes(1)
    expect(onHighlightChange).toHaveBeenLastCalledWith('item 1')
    engine.onKeyDown(key(root, 'Enter'))
    expect(p.getValue()).toBe('item 1')
  })

  it('in virtual focus, moves the highlight from the owner and leaves Space to it', () => {
    const input = document.createElement('input')
    const root = document.createElement('div')
    document.body.append(input, root)
    const p = params({ focus: 'virtual' })
    const engine = createListboxEngine(() => p)
    const rows = ['one', 'two'].map((label) => {
      const row = document.createElement('div')
      row.textContent = label
      root.append(row)
      cleanups.push(engine.registerItem(row, () => ({ value: label, disabled: label === 'one' })))
      return row
    })
    input.focus()
    engine.onKeyDown(key(input, 'ArrowDown'))
    expect(engine.highlightedElement).toBe(rows[1])
    expect(document.activeElement).toBe(input)
    const space = key(input, ' ')
    engine.onKeyDown(space)
    expect(space.defaultPrevented).toBe(false)
    expect(p.commit).not.toHaveBeenCalled()
    engine.onItemHover(rows[0])
    expect(engine.highlightedElement).toBe(rows[1])
    engine.leave()
    expect(engine.highlightedIndex).toBe(-1)
  })
})

describe('listboxRoot', () => {
  let s: Awaited<ReturnType<typeof load>>
  async function load() {
    const k = await loadKernel()
    const kernel = await import('@hamur/ui-core/primitive/index')
    const { listboxRoot } = await import('../src/listbox-engine')
    const primitive = kernel.definePrimitive({
      name: 'listbox-engine-test',
      options: kernel.defineOptions({}),
      uses: [
        listboxRoot({
          params: (_: unknown, __: unknown, api: { setValue(next: unknown): void }) => ({
            ...params({ focus: 'virtual', items: ITEMS, virtualized: true }),
            commit: (next: unknown) => api.setValue(next),
          }),
          value: (state: { value: unknown }) => state.value,
          meta: (_: unknown, __: unknown, props: { value?: unknown }) => ({
            value: props.value,
            disabled: false,
          }),
        }),
      ],
      state: () => ({ value: null as unknown }),
      api: (context: any) => ({ setValue: (next: unknown) => context.set('value', next) }),
      slots: (slot: any) => ({
        root: slot({ attrs: { role: 'listbox' } }),
        item: slot({
          props: { value: kernel.opt.value<unknown>() },
          attrs: {
            'data-highlighted': (state: any, _: unknown, props: { value?: unknown }) =>
              state.highlighted.is(props.value) ? '' : undefined,
            'aria-selected': (state: any, _: unknown, props: { value?: unknown }) =>
              String(state.selected.has(props.value)),
          },
        }),
      }),
    })
    return { ...k, kernel, primitive }
  }
  beforeAll(async () => {
    s = await load()
  })

  it('notifies at most 2 parts when the highlight moves in a 1,000-item list', () => {
    const instance = s.kernel.createInstance(s.primitive as any, { host: s.testHost.host() })
    const items = ITEMS.map((value) => s.testHost.render(instance, 'item', { key: value, value }))
    const notified = () => items.reduce((sum, item) => sum + item.notified, 0)
    const { listbox } = instance.api as any
    listbox.highlight(500)
    expect(notified()).toBe(1)
    listbox.highlight(501)
    expect(notified()).toBe(3)
    expect(items[500].result.attrs['data-highlighted']).toBe(undefined)
    expect(items[501].result.attrs['data-highlighted']).toBe('')

    const root = document.createElement('div')
    listbox.onKeyDown(key(root, 'Enter'))
    expect((instance.state as any).value).toBe('item 501')
    expect(items[501].result.attrs['aria-selected']).toBe('true')
    expect(notified()).toBe(4)
    instance.destroy()
  })
})
