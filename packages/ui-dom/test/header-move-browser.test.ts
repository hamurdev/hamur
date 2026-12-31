import { expect, it, vi } from 'vitest'
import { addStickyLayer } from '../src/sticky-layers'

async function settle() {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => requestAnimationFrame(resolve))
}

const box = () => {
  const scroller = document.createElement('div')
  scroller.style.cssText = 'height:150px;width:340px;overflow:auto'
  const wrapper = document.createElement('section')
  wrapper.style.height = '1000px'
  scroller.append(wrapper)
  document.body.append(scroller)
  return { scroller, wrapper }
}

const browser = it.skipIf(typeof document === 'undefined')

browser('moves a sticky header between fixed-size wrappers without a resize', async () => {
  const a = box()
  const b = box()
  const element = document.createElement('header')
  element.style.cssText = 'height:80px;position:sticky;top:0'
  a.wrapper.append(element)
  const listener = vi.fn()
  const layer = addStickyLayer(element, { side: 'top' }, listener)
  try {
    await settle()
    expect(layer.scroller).toBe(a.scroller)
    expect(a.scroller.style.getPropertyValue('--sticky-scroll-padding-top')).toBe('80px')
    b.wrapper.append(element)
    await settle()
    expect(layer.scroller).toBe(b.scroller)
    expect(a.scroller.style.getPropertyValue('--sticky-scroll-padding-top')).toBe('')
    expect(b.scroller.style.getPropertyValue('--sticky-scroll-padding-top')).toBe('80px')
    listener.mockClear()
    a.scroller.scrollTop = 100
    await settle()
    expect(listener).not.toHaveBeenCalled()
    b.scroller.scrollTop = 100
    await settle()
    expect(listener).toHaveBeenCalled()
  } finally {
    layer.dispose()
    a.scroller.remove()
    b.scroller.remove()
  }
})
