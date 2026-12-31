// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { loadKernel } from '../../../ui-core/test/primitive/kernel'
import { bindPart } from '../../src/primitive'
import { mount } from './mount'

describe('segmentGroupPrimitive in the DOM', () => {
  let k: Awaited<ReturnType<typeof loadKernel>>
  let segment: typeof import('../../src/segment-group')
  const unmounts: (() => void)[] = []
  beforeAll(async () => {
    k = await loadKernel()
    segment = await import('../../src/segment-group')
  })
  afterEach(() => {
    for (const unmount of unmounts.splice(0)) unmount()
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  const host = () => k.testHost.host()
  const group = (options: Record<string, unknown> = {}) =>
    k.kernel.createInstance(segment.segmentGroupPrimitive, { host: host(), options })
  const item = (linked: ReturnType<typeof group>, value: string) => {
    const instance = k.kernel.createInstance(segment.segmentGroupItemPrimitive, {
      host: host(),
      options: { value },
    })
    ;(instance.api as { setGroup(group: unknown): void }).setGroup(linked)
    return instance
  }
  const render = (
    instance: { part: unknown },
    slot: string,
    container?: () => Element | null | undefined,
  ) => {
    const part = mount(instance as never, slot, { container })
    unmounts.push(part.unmount)
    return part.element
  }

  it('renders the Root as a radiogroup with its orientation', () => {
    const root = render(group({ orientation: 'vertical' }), 'root')
    expect(root.getAttribute('role')).toBe('radiogroup')
    expect(root.getAttribute('aria-orientation')).toBe('vertical')
    expect(root.getAttribute('data-orientation')).toBe('vertical')
  })

  it('renders an Item as a radio of the group, with the group orientation, checked by its value', () => {
    const instance = group({ defaultValue: 'b' })
    const a = render(item(instance, 'a'), 'root')
    const b = render(item(instance, 'b'), 'root')
    expect(a.getAttribute('role')).toBe('radio')
    expect(a.getAttribute('aria-checked')).toBe('false')
    expect(b.getAttribute('aria-checked')).toBe('true')
    expect(b.getAttribute('data-orientation')).toBe('horizontal')
  })

  it('renders the Indicator only while a value is checked, hidden until it is measured', () => {
    expect(render(group(), 'indicator').isConnected).toBe(false)
    const indicator = render(group({ defaultValue: 'a' }), 'indicator')
    expect(indicator.isConnected).toBe(true)
    expect(indicator.getAttribute('role')).toBe('presentation')
    expect(indicator.hasAttribute('hidden')).toBe(true)
    expect(indicator.getAttribute('data-activation-direction')).toBe('none')
  })

  it('clears data-resizing when the Root rebinds before the frame ends', () => {
    const instance = group({ defaultValue: 'a' })
    const root = document.createElement('div')
    document.body.append(root)
    const detach = bindPart(instance, 'root', root, {})
    const checked = render(item(instance, 'a'), 'root', () => root)
    let width = 60
    Object.defineProperties(checked, {
      offsetWidth: { get: () => width },
      offsetHeight: { value: 30 },
    })
    const indicator = render(instance, 'indicator', () => root)
    expect(indicator.hasAttribute('hidden')).toBe(false)
    width = 70
    render(item(instance, 'b'), 'root', () => root)
    instance.api.controller.sync()
    expect(indicator.hasAttribute('data-resizing')).toBe(true)
    detach()
    unmounts.push(bindPart(instance, 'root', root, {}))
    expect(indicator.hasAttribute('data-resizing')).toBe(false)
  })

  it('restores only the registered radio on reset, even with a foreign radio beside the Item', () => {
    vi.useFakeTimers()
    try {
      const instance = group({ defaultValue: 'a', name: 'view' })
      const form = document.createElement('form')
      document.body.append(form)
      const root = render(instance, 'root', () => form)
      root.setAttribute('aria-label', 'View')
      const a = item(instance, 'a')
      const checked = render(a, 'root', () => root)
      checked.textContent = 'A'
      const input = mount(a, 'input', { tag: 'input', container: () => root })
      unmounts.push(input.unmount)
      const owned = input.element as HTMLInputElement
      const foreign = document.createElement('input')
      foreign.type = 'radio'
      foreign.name = 'other'
      checked.after(foreign)
      owned.checked = false
      form.dispatchEvent(new Event('reset'))
      vi.advanceTimersByTime(0)
      expect(foreign.checked).toBe(false)
      expect(owned.checked).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('registers its Items with the controller, which warns for two Items of one value', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const instance = group()
    const root = render(instance, 'root')
    render(item(instance, 'a'), 'root', () => root)
    expect(warn).not.toHaveBeenCalled()
    render(item(instance, 'a'), 'root', () => root)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0][0])).toContain('two Items share the value "a"')
  })
})
