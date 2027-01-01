// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { loadKernel } from '../../../ui-core/test/primitive/kernel'
import { mount } from './mount'

describe('skipNavLinkPrimitive', () => {
  let k: Awaited<ReturnType<typeof loadKernel>>
  let module: typeof import('../../src/skip-nav-link')
  const cleanups: (() => void)[] = []
  beforeAll(async () => {
    k = await loadKernel()
    module = await import('../../src/skip-nav-link')
  })
  afterEach(() => {
    for (const cleanup of cleanups.splice(0).toReversed()) cleanup()
  })

  function setup() {
    const instance = k.kernel.createInstance(module.skipNavLinkPrimitive, {
      host: k.testHost.host(),
      options: {},
    })
    cleanups.push(() => instance.destroy())
    function attach() {
      const part = mount(instance as never, 'root', { tag: 'a' })
      cleanups.push(part.unmount)
      return part
    }
    return attach
  }

  function pointer(target: Element, type: string, pointerId: number) {
    target.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { pointerId }))
  }

  it('stays revealed until the last pointer pressed on the link releases', () => {
    const attach = setup()
    const { element } = attach()
    expect(element.hasAttribute('data-revealed')).toBe(false)
    pointer(element, 'pointerdown', 1)
    pointer(document.body, 'pointerup', 2)
    expect(element.hasAttribute('data-revealed')).toBe(true)
    pointer(element, 'pointerdown', 2)
    pointer(document.body, 'pointercancel', 1)
    expect(element.hasAttribute('data-revealed')).toBe(true)
    pointer(document.body, 'pointerup', 2)
    expect(element.hasAttribute('data-revealed')).toBe(false)
  })

  it('clears every held pointer when the window loses focus', () => {
    const { element } = setup()()
    pointer(element, 'pointerdown', 1)
    pointer(element, 'pointerdown', 2)
    expect(element.hasAttribute('data-revealed')).toBe(true)
    window.dispatchEvent(new Event('blur'))
    expect(element.hasAttribute('data-revealed')).toBe(false)
    pointer(element, 'pointerdown', 1)
    pointer(document.body, 'pointerup', 2)
    expect(element.hasAttribute('data-revealed')).toBe(true)
    pointer(document.body, 'pointerup', 1)
    expect(element.hasAttribute('data-revealed')).toBe(false)
  })

  it.each(['focus', 'pointerdown'])('clears %s when a different link mounts', (type) => {
    const attach = setup()
    const first = attach()
    pointer(first.element, type, 1)
    expect(first.element.hasAttribute('data-revealed')).toBe(true)
    cleanups.pop()!()
    const second = attach()
    expect(second.element.hasAttribute('data-revealed')).toBe(false)
  })
})
