// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { resolveScrollInset } from '@hamur/ui-core'
import { loadKernel } from '../../../ui-core/test/primitive/kernel'
import { DrawerVirtualKeyboardController } from '../../src/drawer-virtual-keyboard'
import { suspendScrollAnchoring } from '../../src/scroll-anchoring'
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

  describe('swipe area', () => {
    function setup() {
      const instance = create()
      const area = render(instance, 'swipeArea', { tag: 'div', props: { key: 'area' } }).element
      instance.hydrated()
      function touch(type: string, ...positions: number[]) {
        const touches = positions.map((clientY, identifier) => ({
          clientX: 10,
          clientY,
          identifier,
        }))
        const event = new Event(type, { bubbles: true, cancelable: true })
        Object.defineProperty(event, 'touches', { value: touches })
        area.dispatchEvent(event)
      }
      return { area, instance, touch }
    }

    it.each(['touchstart', 'touchmove'])('stops a swipe on a second touch at %s', (type) => {
      const { area, instance, touch } = setup()
      touch('touchstart', 300)
      expect(area.hasAttribute('data-swiping')).toBe(true)
      touch(type, 300, 240)
      expect(area.hasAttribute('data-swiping')).toBe(false)
      touch('touchmove', 200, 260)
      touch('touchend', 200)
      touch('touchmove', 100)
      touch('touchend')
      expect(instance.state.open).toBe(false)
      touch('touchstart', 300)
      touch('touchmove', 290)
      touch('touchmove', 100)
      touch('touchend')
      expect(instance.state.open).toBe(true)
    })

    it.each([
      { type: 'touchcancel', remaining: [] },
      { type: 'touchend', remaining: [200] },
    ])('undoes a partial opening on $type with $remaining', ({ type, remaining }) => {
      const { area, instance, touch } = setup()
      touch('touchstart', 300)
      touch('touchmove', 290)
      touch('touchmove', 100)
      expect(instance.state.open).toBe(true)
      touch(type, ...remaining)
      expect(instance.state.open).toBe(false)
      expect(area.hasAttribute('data-swiping')).toBe(false)
    })

    it('undoes a partial opening on pointercancel', () => {
      const { area, instance } = setup()
      function pointer(type: string, clientY: number) {
        area.dispatchEvent(
          new PointerEvent(type, { bubbles: true, pointerId: 1, buttons: 1, clientY }),
        )
      }
      pointer('pointerdown', 300)
      pointer('pointermove', 290)
      pointer('pointermove', 100)
      expect(instance.state.open).toBe(true)
      pointer('pointercancel', 100)
      expect(instance.state.open).toBe(false)
    })
  })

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
        'position:fixed;top:0;box-sizing:border-box;height:400px;overflow:auto;' +
        'overflow-anchor:auto !important;padding-bottom:12px !important;scroll-padding-bottom:10% !important'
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
      const release = suspendScrollAnchoring(element)
      input.blur()
      await vi.waitFor(() => expect(element.style.scrollPaddingBottom).toBe('10%'))
      expect(element.style.paddingBottom).toBe('12px')
      expect(element.style.getPropertyPriority('padding-bottom')).toBe('important')
      expect(element.style.getPropertyPriority('scroll-padding-bottom')).toBe('important')
      expect(element.style.overflowAnchor).toBe('none')
      release()
      expect(element.style.overflowAnchor).toBe('auto')
      expect(element.style.getPropertyPriority('overflow-anchor')).toBe('important')
    },
  )

  async function coverField() {
    vi.spyOn(window.visualViewport!, 'height', 'get').mockReturnValue(200)
    const viewport = document.createElement('div')
    const element = document.createElement('div')
    element.style.cssText = 'position:fixed;top:0;height:400px;overflow:auto'
    const input = document.createElement('input')
    element.append(input)
    viewport.append(element)
    document.body.append(viewport)
    const controller = new DrawerVirtualKeyboardController(() => ({
      open: true,
      mounted: true,
      modal: false,
      nestedDrawerOpen: false,
      viewportElement: viewport,
    }))
    unmounts.push(controller.syncListeners()!)
    input.focus()
    await vi.waitFor(() => expect(element.style.overflowAnchor).toBe('none'))
    expect(element.style.paddingBottom).not.toBe('')
    return { controller, style: element.style }
  }

  describe.skipIf(/jsdom/.test(navigator.userAgent))('keyboard slack', () => {
    it('restores styles on disposal before the listener cleanup runs', async () => {
      const { controller, style } = await coverField()
      controller.dispose()
      expect(style.paddingBottom).toBe('')
      expect(style.scrollPaddingBottom).toBe('')
      expect(style.overflowAnchor).toBe('')
    })

    it('preserves new padding values and priorities set while the keyboard is open', async () => {
      const { controller, style } = await coverField()
      style.paddingBottom = '23px'
      const padding = style.scrollPaddingBottom
      style.setProperty('scroll-padding-bottom', padding, 'important')
      controller.dispose()
      expect(style.paddingBottom).toBe('23px')
      expect(style.scrollPaddingBottom).toBe(padding)
      expect(style.getPropertyPriority('scroll-padding-bottom')).toBe('important')
      expect(style.overflowAnchor).toBe('')
    })
  })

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
