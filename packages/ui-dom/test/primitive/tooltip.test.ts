// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { loadKernel } from '../../../ui-core/test/primitive/kernel'
import { mount } from './mount'

async function loadTooltip() {
  const k = await loadKernel()
  const kernel = await import('@hamur/ui-core/primitive/index')
  const { tooltipPrimitive } = await import('../../src/tooltip')
  return { ...k, kernel, tooltipPrimitive }
}

describe('Tooltip through bindPart', () => {
  let s: Awaited<ReturnType<typeof loadTooltip>>
  const unmounts: (() => void)[] = []
  beforeAll(async () => {
    s = await loadTooltip()
  })
  afterEach(() => {
    for (const unmount of unmounts.splice(0).reverse()) unmount()
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  const create = (options: Record<string, unknown> = {}) =>
    s.kernel.createInstance(s.tooltipPrimitive, { host: s.testHost.host(), options })
  const render = (...args: Parameters<typeof mount>) => {
    const part = mount(...args)
    unmounts.push(part.unmount)
    return part
  }

  it.each([
    { root: 'mounted', destroy: false, revive: false },
    { root: 'destroyed', destroy: true, revive: false },
    { root: 'revived in the same task', destroy: true, revive: true },
  ])('handles trigger removal with the root $root', async ({ destroy, revive }) => {
    const onOpenChange = vi.fn()
    const onOpenChangeComplete = vi.fn()
    const instance = create({ onOpenChange, onOpenChangeComplete })
    instance.keep()
    unmounts.push(() => instance.destroy())
    const trigger = mount(instance, 'trigger', {
      tag: 'button',
      props: { id: 'trigger', key: 'trigger', delay: 0 },
    })
    render(instance, 'portal')
    render(instance, 'positioner')
    render(instance, 'popup')
    trigger.element.dispatchEvent(new MouseEvent('mouseenter'))
    expect(instance.state.open).toBe(true)
    trigger.unmount()
    if (destroy) instance.destroy()
    if (revive) {
      instance.keep()
      void instance.api
    }
    await new Promise((resolve) => setTimeout(resolve, 0))

    const alive = !destroy || revive
    expect(onOpenChange.mock.calls.map(([open]) => open)).toEqual(alive ? [true, false] : [true])
    // A real browser may still be opening when the trigger leaves.
    if (alive) await vi.waitFor(() => expect(onOpenChangeComplete).toHaveBeenCalledWith(false))
    else expect(onOpenChangeComplete).not.toHaveBeenCalled()
  })

  describe('asleep', () => {
    it('adds no document listener for 100 closed tooltips, and the first hover opens one', () => {
      const added = vi.spyOn(document, 'addEventListener')
      const instances = Array.from({ length: 100 }, () => create())
      const triggers = instances.map(
        (instance, index) =>
          render(instance, 'trigger', {
            tag: 'button',
            props: { id: `trigger-${index}`, key: `trigger-${index}`, delay: 0 },
          }).element,
      )
      for (const instance of instances) {
        render(instance, 'portal')
        render(instance, 'positioner')
        render(instance, 'popup')
      }
      expect(added).toHaveBeenCalledTimes(0)
      expect(instances.some((instance) => instance.awake)).toBe(false)

      triggers[7].dispatchEvent(new MouseEvent('mouseenter'))
      expect(instances[7].awake).toBe(true)
      expect(instances[7].state.open).toBe(true)
      expect(triggers[7].hasAttribute('data-popup-open')).toBe(true)
      expect(instances.filter((instance) => instance.awake)).toHaveLength(1)
    })
  })
})
