// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { reset as resetWarnings } from '@hamur/ui-utils/warn'
import { SORTABLE_LIST_STEP_STATUS_DELAY } from '@hamur/ui-core'
import { SortableListController } from '../src/sortable-list'
import type { SortableListControllerParams } from '../src/sortable-list'

const FRUITS = ['Apples', 'Bananas', 'Cherries']

let warnSpy: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.useFakeTimers()
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  document.body.innerHTML = ''
  warnSpy.mockRestore()
  vi.useRealTimers()
  resetWarnings()
})

function setup(overrides: Partial<SortableListControllerParams> = {}, inForm = false) {
  const state = { value: FRUITS.slice() as unknown[] }
  const setValue = vi.fn((value: unknown[], details: any) => {
    if (!details.isCanceled) {
      state.value = value
    }
  })
  const params = (): SortableListControllerParams => ({
    value: state.value,
    defaultValue: FRUITS,
    comparer: Object.is,
    itemToStringLabel: String,
    canMove: undefined,
    orientation: 'vertical',
    direction: 'ltr',
    dragActivator: 'handle',
    longPressDelay: 250,
    disabled: false,
    readOnly: false,
    labels: undefined,
    form: undefined,
    setValue,
    ...overrides,
  })
  const controller = new SortableListController(params)

  const host = document.createElement(inForm ? 'form' : 'div')
  const root = document.createElement('div')
  const list = document.createElement('ol')
  const status = document.createElement('div')
  const after = document.createElement('button')
  root.append(list, status)
  host.append(root, after)
  document.body.append(host)

  const parts = new Map<unknown, { item: HTMLLIElement; handle: HTMLButtonElement }>()
  const cleanups = new Map<unknown, () => void>()

  function addItem(value: unknown) {
    const item = document.createElement('li')
    const handle = document.createElement('button')
    handle.textContent = ''
    item.append(handle)
    const props = controller.getHandleProps(value, { disabled: false }) as Record<string, any>
    handle.addEventListener('keydown', props.onKeyDown)
    handle.addEventListener('keyup', props.onKeyUp)
    handle.addEventListener('click', props.onClick)
    handle.addEventListener('blur', props.onBlur)
    const unregisterItem = controller.registerItem(item, value, () => false)
    const unregisterHandle = controller.registerHandle(handle, value, () => false)
    cleanups.set(value, () => {
      unregisterHandle()
      unregisterItem()
    })
    parts.set(value, { item, handle })
  }

  function render() {
    for (const [value, cleanup] of cleanups) {
      if (!state.value.includes(value)) {
        cleanup()
        parts.get(value)!.item.remove()
        parts.delete(value)
        cleanups.delete(value)
      }
    }
    for (const value of state.value) {
      if (!parts.has(value)) {
        addItem(value)
      }
      list.append(parts.get(value)!.item)
    }
    controller.afterRender(state.value)
  }

  function recreate(value: unknown) {
    cleanups.get(value)!()
    cleanups.delete(value)
    parts.get(value)!.item.remove()
    parts.delete(value)
    render()
  }

  controller.registerList(list)
  controller.setStatusElement(status)
  controller.mount(root)
  render()

  const key = (value: unknown, init: KeyboardEventInit) =>
    parts
      .get(value)!
      .handle.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }),
      )

  return {
    controller,
    state,
    setValue,
    parts,
    status,
    host,
    after,
    render,
    recreate,
    key,
    handle: (value: unknown) => parts.get(value)!.handle,
    item: (value: unknown) => parts.get(value)!.item,
  }
}

describe('SortableListController', () => {
  it('commits a keyboard grab once on drop, with the move details', () => {
    const t = setup()
    t.handle('Apples').focus()
    t.key('Apples', { key: 'Enter' })
    expect(t.controller.getSnapshot().grabbed).toBe(true)
    t.key('Apples', { key: 'ArrowDown' })
    t.key('Apples', { key: 'ArrowDown' })
    expect(t.setValue).not.toHaveBeenCalled()

    t.key('Apples', { key: ' ' })

    expect(t.setValue).toHaveBeenCalledTimes(1)
    const [value, details] = t.setValue.mock.calls[0]
    expect(value).toEqual(['Bananas', 'Cherries', 'Apples'])
    expect(details.reason).toBe('keyboard')
    expect({ item: details.item, from: details.from, to: details.to }).toEqual({
      item: 'Apples',
      from: 0,
      to: 2,
    })
    expect(t.status.textContent).toContain('Apples dropped, position 3 of 3')
    expect(t.controller.getSnapshot().sorting).toBe(false)
  })

  it('announces a step only after the step delay', () => {
    const t = setup()
    t.key('Apples', { key: 'Enter' })
    expect(t.status.textContent).toContain('Apples picked up, position 1 of 3')
    t.key('Apples', { key: 'ArrowDown' })

    vi.advanceTimersByTime(SORTABLE_LIST_STEP_STATUS_DELAY - 1)
    expect(t.status.textContent).not.toContain('Apples, position 2 of 3')
    vi.advanceTimersByTime(1)
    expect(t.status.textContent).toContain('Apples, position 2 of 3')
  })

  it('writes the preview variables during a grab and clears them on Escape without a change', () => {
    const t = setup()
    t.key('Apples', { key: 'Enter' })
    t.key('Apples', { key: 'ArrowDown' })
    expect(t.item('Apples').style.getPropertyValue('--sortable-item-translate-y')).not.toBe('')

    t.key('Apples', { key: 'Escape' })

    expect(t.setValue).not.toHaveBeenCalled()
    expect(t.item('Apples').style.getPropertyValue('--sortable-item-translate-y')).toBe('')
    expect(t.status.textContent).toContain('Move canceled, Apples back at position 1 of 3')
  })

  it('clears the preview in afterRender when the new value renders', () => {
    const t = setup()
    t.key('Apples', { key: 'Enter' })
    t.key('Apples', { key: 'ArrowDown' })
    t.key('Apples', { key: 'Enter' })
    expect(t.setValue).toHaveBeenCalledTimes(1)

    t.render()

    expect(t.item('Apples').style.getPropertyValue('--sortable-item-translate-y')).toBe('')
    expect(t.item('Bananas').style.getPropertyValue('--sortable-item-translate-y')).toBe('')
  })

  it('keeps focus on the moved Handle after the Items are re-created', () => {
    const t = setup()
    t.handle('Bananas').focus()
    t.key('Bananas', { key: 'ArrowUp', altKey: true })
    expect(t.state.value).toEqual(['Bananas', 'Apples', 'Cherries'])

    const old = t.handle('Bananas')
    t.recreate('Bananas')

    expect(t.handle('Bananas')).not.toBe(old)
    expect(document.activeElement).toBe(t.handle('Bananas'))
  })

  it('focuses the Handle at the moved index on the next frame when the moved item is gone', () => {
    const setValue = vi.fn()
    const t = setup({
      setValue: (value, details) => {
        setValue(value, details)
        t.state.value = value.filter((entry) => entry !== 'Bananas')
      },
    })
    t.handle('Bananas').focus()
    t.key('Bananas', { key: 'ArrowDown', altKey: true })
    t.render()
    expect(document.activeElement).toBe(document.body)

    vi.advanceTimersByTime(20)

    expect(document.activeElement).toBe(t.handle('Cherries'))
  })

  it('preserves focus moved outside by onValueChange before the reordered items render', () => {
    const t = setup({
      setValue: (value) => {
        t.state.value = value
        t.after.focus()
      },
    })
    t.handle('Bananas').focus()
    t.key('Bananas', { key: 'ArrowDown', altKey: true })
    expect(document.activeElement).toBe(t.after)
    t.render()
    expect(t.state.value).toEqual(['Apples', 'Cherries', 'Bananas'])
    expect(document.activeElement).toBe(t.after)
  })

  it('leaves focus where the app moved it when the moved item is gone', () => {
    const t = setup({
      setValue: (value) => {
        t.state.value = value.filter((entry) => entry !== 'Bananas')
      },
    })
    t.handle('Bananas').focus()
    t.key('Bananas', { key: 'ArrowDown', altKey: true })
    t.render()
    t.after.focus()

    vi.advanceTimersByTime(20)

    expect(document.activeElement).toBe(t.after)
  })

  it('leaves focus outside when a controlled move does not rerender the items', () => {
    const setValue = vi.fn()
    const t = setup({ setValue })
    t.handle('Bananas').focus()
    t.key('Bananas', { key: 'ArrowDown', altKey: true })
    expect(setValue).toHaveBeenCalledOnce()
    t.after.focus()
    vi.advanceTimersByTime(20)
    expect(document.activeElement).toBe(t.after)
  })

  it('cancels the grab when the moving item becomes disabled', () => {
    const t = setup()
    t.handle('Apples').focus()
    t.key('Apples', { key: 'Enter' })
    t.key('Apples', { key: 'ArrowDown' })
    expect(t.controller.getSnapshot().sorting).toBe(true)
    const unregister = t.controller.registerItem(t.item('Apples'), 'Apples', () => true)
    t.controller.afterRender(t.state.value)
    vi.advanceTimersByTime(SORTABLE_LIST_STEP_STATUS_DELAY)
    expect(t.controller.getSnapshot().sorting).toBe(false)
    expect(t.status.textContent).toBe('Move canceled, Apples back at position 1 of 3')
    expect(t.setValue).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(t.handle('Apples'))
    unregister()
  })

  it.each([
    { kind: 'keyboard', disabled: true },
    { kind: 'pointer', disabled: true },
    { kind: 'keyboard', disabled: false },
  ])(
    'rechecks a $kind move after the old registration leaves (replacement disabled: $disabled)',
    async ({ kind, disabled }) => {
      const t = setup({
        comparer: (a, b) => (a.id ?? a) === (b.id ?? b),
        itemToStringLabel: (item) => item.name ?? item,
      })
      onTestFinished(() => t.controller.dispose())
      const old = { id: 1, name: 'Apples' }
      const next = { id: 1, name: 'Gala' }
      t.state.value = [old, 'Bananas', 'Cherries']
      t.render()
      const element = t.item(old)
      const unregister = t.controller.registerItem(element, old, () => false)
      if (kind === 'keyboard') {
        t.key(old, { key: 'Enter' })
        t.key(old, { key: 'ArrowDown' })
      } else {
        const handle = t.handle(old)
        const props = t.controller.getHandleProps(old, { disabled: false })
        handle.addEventListener('pointerdown', props.onPointerDown)
        const pointer = { pointerId: 1, pointerType: 'mouse', isPrimary: true }
        handle.dispatchEvent(new PointerEvent('pointerdown', pointer))
        document.dispatchEvent(new PointerEvent('pointermove', { ...pointer, clientY: 10 }))
      }
      expect(t.controller.getSnapshot().sorting).toBe(true)
      const replacement = document.createElement('li')
      element.after(replacement)
      t.controller.registerItem(replacement, next, () => disabled)
      t.state.value = [next, 'Bananas', 'Cherries']
      t.controller.afterRender(t.state.value)
      unregister()
      element.remove()
      await Promise.resolve()
      expect(t.controller.getSnapshot().sorting).toBe(!disabled)
      expect(t.setValue).not.toHaveBeenCalled()
      if (disabled) {
        expect(t.status.textContent).toBe('Move canceled, Gala back at position 1 of 3')
        expect(element.style.getPropertyValue('--sortable-item-translate-y')).toBe('')
      }
    },
  )

  it('uses the current value for allowed steps and announcements during a grab', () => {
    const t = setup({
      comparer: (a, b) => (a.id ?? a) === (b.id ?? b),
      itemToStringLabel: (item) => item.name ?? item,
      canMove: ({ item, to }) => item !== 'Apples' || to !== 1,
    })
    t.handle('Apples').focus()
    t.key('Apples', { key: 'Enter' })
    expect(t.status.textContent).toContain('Apples picked up')
    const update = (name: string) => {
      t.state.value = [{ id: 'Apples', name }, 'Bananas', 'Cherries']
      t.controller.afterRender(t.state.value)
    }
    update('Gala')
    t.key('Apples', { key: 'ArrowDown' })
    update('Pink Lady')
    vi.advanceTimersByTime(SORTABLE_LIST_STEP_STATUS_DELAY)
    expect(t.status.textContent).toBe('Pink Lady, position 2 of 3')
    t.key('Apples', { key: 'Escape' })
    expect(t.status.textContent).toBe('Move canceled, Pink Lady back at position 1 of 3')
    expect(t.setValue).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(t.handle('Apples'))
  })

  it('cancels a grab when the value changes from outside', () => {
    const t = setup()
    t.key('Apples', { key: 'Enter' })
    t.state.value = ['Cherries', 'Bananas', 'Apples']
    t.render()

    expect(t.controller.getSnapshot().sorting).toBe(false)
    expect(t.setValue).not.toHaveBeenCalled()
  })

  it('restores the default value after a form reset, with reason none', () => {
    const t = setup({}, true)
    t.state.value = ['Cherries', 'Bananas', 'Apples']
    t.render()

    t.host.dispatchEvent(new Event('reset', { bubbles: true, cancelable: true }))
    expect(t.setValue).not.toHaveBeenCalled()
    vi.advanceTimersByTime(0)

    expect(t.setValue).toHaveBeenCalledTimes(1)
    expect(t.setValue.mock.calls[0][0]).toEqual(FRUITS)
    expect(t.setValue.mock.calls[0][1].reason).toBe('none')
  })

  it('does nothing after dispose: no pending step status, no reset, no document listener', () => {
    const t = setup({}, true)
    t.key('Apples', { key: 'Enter' })
    t.key('Apples', { key: 'ArrowDown' })
    t.status.textContent = ''
    t.state.value = ['Cherries', 'Bananas', 'Apples']

    t.controller.dispose()
    t.host.dispatchEvent(new Event('reset', { bubbles: true, cancelable: true }))
    document.body.click()
    vi.advanceTimersByTime(1000)

    expect(t.status.textContent).toBe('')
    expect(t.setValue).not.toHaveBeenCalled()
  })

  it('warns once when a registered Item is not in the value', () => {
    const t = setup()
    const stray = document.createElement('li')
    const strayHandle = document.createElement('button')
    stray.append(strayHandle)
    t.item('Apples').parentElement!.append(stray)
    t.controller.registerItem(stray, 'Moon', () => false)
    t.controller.registerHandle(strayHandle, 'Moon', () => false)
    t.render()
    vi.advanceTimersByTime(0)
    t.render()
    vi.advanceTimersByTime(0)

    const messages = warnSpy.mock.calls.map((call: unknown[]) => String(call[0]))
    expect(
      messages.filter((message: string) => message.includes("not in the Root's value")),
    ).toHaveLength(1)
  })

  it.each([1.5, NaN])('refuses an invalid imperative index %s before canMove', (to) => {
    const canMove = vi.fn(() => true)
    const t = setup({ canMove })
    expect(t.controller.move('Bananas', to)).toBe(false)
    expect(canMove).not.toHaveBeenCalled()
    expect(t.setValue).not.toHaveBeenCalled()
  })

  it('refuses an imperative move that canMove refuses or that is out of range', () => {
    const t = setup({ canMove: ({ to }) => to !== 0 })
    expect(t.controller.move('Bananas', 0)).toBe(false)
    expect(t.controller.move('Bananas', 3)).toBe(false)
    expect(t.setValue).not.toHaveBeenCalled()
    expect(t.controller.move('Bananas', 2)).toBe(true)
    expect(t.setValue.mock.calls[0][1].reason).toBe('imperative-action')
  })
})
