// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { resolveScrollInset } from '@hamur/ui-core'
import { loadKernel } from '../../../ui-core/test/primitive/kernel'
import { mount } from './mount'

async function loadDrawer() {
  const k = await loadKernel()
  const kernel = await import('@hamur/ui-core/primitive/index')
  const { drawerPrimitive, drawerVirtualKeyboard } = await import('../../src/drawer')
  return { ...k, kernel, drawerPrimitive, drawerVirtualKeyboard }
}

describe('Drawer through bindPart', () => {
  let s: Awaited<ReturnType<typeof loadDrawer>>
  const unmounts: (() => void)[] = []
  beforeAll(async () => {
    s = await loadDrawer()
  })
  afterEach(() => {
    for (const unmount of unmounts.splice(0).reverse()) unmount()
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  const create = (options: Record<string, unknown> = {}) =>
    s.kernel.createInstance(s.drawerPrimitive, { host: s.testHost.host(), options })
  const render = (...args: Parameters<typeof mount>) => {
    const part = mount(...args)
    unmounts.push(part.unmount)
    return part
  }

  describe('active trigger', () => {
    it.each([
      { name: 'swipe area then trigger', order: ['area', 'trigger'] },
      { name: 'trigger then swipe area', order: ['trigger', 'area'] },
    ])('is the trigger, not the swipe area, whichever binds first: $name', ({ order }) => {
      const instance = create({ defaultOpen: true })
      let trigger!: HTMLElement
      for (const slot of order) {
        if (slot === 'area') {
          render(instance, 'swipeArea', { tag: 'div', props: { id: 'area', key: 'area' } })
        } else {
          trigger = render(instance, 'trigger', {
            tag: 'button',
            props: { id: 'trigger', key: 'trigger' },
          }).element
        }
      }
      render(instance, 'portal')
      render(instance, 'viewport')
      render(instance, 'popup')

      expect(trigger.hasAttribute('data-popup-open')).toBe(true)
    })
  })

  it.skipIf(/jsdom/.test(navigator.userAgent))(
    'keeps percentage scroll padding responsive while the keyboard covers the drawer',
    async () => {
      vi.spyOn(window.visualViewport!, 'height', 'get').mockReturnValue(200)
      const instance = create({ defaultOpen: true, modal: false })
      render(instance, 'portal')
      const viewport = render(instance, 'viewport', { tag: 'div' }).element
      const popup = render(instance, 'popup', { tag: 'div', container: () => viewport }).element
      const element = document.createElement('div')
      element.style.cssText =
        'position:fixed;top:0;box-sizing:border-box;height:400px;overflow:auto;scroll-padding-bottom:10%'
      popup.append(element)
      const input = document.createElement('input')
      const padding = () =>
        resolveScrollInset(getComputedStyle(element).scrollPaddingBottom, element.clientHeight)
      unmounts.push(s.drawerVirtualKeyboard(instance).connect())
      await vi.waitFor(() => expect(document.activeElement).toBe(popup))
      element.append(input)
      expect(padding()).toBe(40)
      input.focus()
      await vi.waitFor(() => expect(padding()).toBe(56))
      element.style.height = '300px'
      expect(padding()).toBe(46)
      input.blur()
      await vi.waitFor(() => expect(element.style.scrollPaddingBottom).toBe('10%'))
    },
  )

  describe('asleep', () => {
    it('adds no document listener for 100 closed drawers, and the first trigger press opens one', () => {
      const added = vi.spyOn(document, 'addEventListener')
      const instances = Array.from({ length: 100 }, () => create())
      const buttons = instances.map(
        (instance, index) =>
          render(instance, 'trigger', {
            tag: 'button',
            props: { id: `trigger-${index}`, key: `trigger-${index}` },
          }).element,
      )
      for (const instance of instances) {
        render(instance, 'portal')
        render(instance, 'viewport')
        render(instance, 'popup')
      }
      expect(added).toHaveBeenCalledTimes(0)
      expect(instances.some((instance) => instance.awake)).toBe(false)

      buttons[7].click()
      expect(instances[7].awake).toBe(true)
      expect(instances[7].state.open).toBe(true)
      expect(buttons[7].getAttribute('aria-expanded')).toBe('true')
      expect(instances.filter((instance) => instance.awake)).toHaveLength(1)
    })
  })
})
