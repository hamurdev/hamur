// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { loadKernel } from '../../../ui-core/test/primitive/kernel'
import { mount } from './mount'

describe('tabsPrimitive in the DOM', () => {
  let k: Awaited<ReturnType<typeof loadKernel>>
  let tabs: typeof import('../../src/tabs')
  const cleanups = new Set<() => void>()
  beforeAll(async () => {
    k = await loadKernel()
    tabs = await import('../../src/tabs')
  })
  afterEach(() => {
    for (const cleanup of cleanups) cleanup()
    vi.restoreAllMocks()
  })

  function setup(options: Record<string, unknown>, value: string | null) {
    const onValueChange = vi.fn()
    const instance = k.kernel.createInstance(tabs.tabsPrimitive, {
      host: k.testHost.host(),
      options: { ...options, onValueChange },
    })
    function render(slot: string, props: Record<string, unknown>, parent?: Element) {
      const part = mount(instance as never, slot, {
        tag: slot === 'tab' ? 'button' : 'div',
        props,
        container: () => parent,
      })
      const remove = () => {
        cleanups.delete(remove)
        part.unmount()
      }
      cleanups.add(remove)
      return { element: part.element, remove }
    }
    const root = render('root', {}).element
    const list = render('list', { activateOnFocus: true }, root).element
    const tab = render('tab', { key: 't', id: 't', value }, list)
    const panel = (id: string) => render('panel', { key: id, id, value, keepMounted: true }, root)
    return { tab, panel, onValueChange, indicator: () => render('indicator', {}, list).element }
  }

  it.each(['value', 'defaultValue'])('keeps %s=null unselected with null parts', async (prop) => {
    const { tab, panel, onValueChange, indicator } = setup({ [prop]: null }, null)
    const content = panel('p').element
    const line = indicator()
    await Promise.resolve()
    expect(tab.element.getAttribute('aria-selected')).toBe('false')
    expect(tab.element.hasAttribute('data-active')).toBe(false)
    expect(content.hidden).toBe(true)
    expect(content.hasAttribute('inert')).toBe(true)
    expect(content.tabIndex).toBe(-1)
    expect(line.isConnected).toBe(false)
    expect(onValueChange).not.toHaveBeenCalled()
  })

  it('restores the previous mounted panel when a replacement leaves', () => {
    const { tab, panel } = setup({ value: 'a' }, 'a')
    const controls = () => tab.element.getAttribute('aria-controls')
    const first = panel('p1')
    expect(controls()).toBe('p1')
    const second = panel('p2')
    expect(controls()).toBe('p2')
    second.remove()
    expect(controls()).toBe('p1')
    first.remove()
    expect(controls()).toBeNull()
  })

  it.each(['pointerup', 'pointercancel'])('activates on focus after a stopped %s', (type) => {
    const { tab, onValueChange } = setup({ value: 'a' }, 'b')
    const { element } = tab
    element.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 2 }))
    element.focus()
    expect(onValueChange).not.toHaveBeenCalled()
    element.blur()
    element.addEventListener(type, (event) => event.stopPropagation(), { once: true })
    element.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 2 }))
    element.focus()
    expect(onValueChange).toHaveBeenCalledTimes(1)
    expect(onValueChange.mock.calls[0][0]).toBe('b')
  })

  it('releases pending pointer listeners when a tab detaches', () => {
    const { tab } = setup({ value: 'a' }, 'b')
    const add = vi.spyOn(document, 'addEventListener')
    const remove = vi.spyOn(document, 'removeEventListener')
    tab.element.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 2 }))
    const end = add.mock.calls.find(([type]) => type === 'pointerup')![1]
    tab.remove()
    expect(remove).toHaveBeenCalledWith('pointerup', end, true)
    expect(remove).toHaveBeenCalledWith('pointercancel', end, true)
  })
})
