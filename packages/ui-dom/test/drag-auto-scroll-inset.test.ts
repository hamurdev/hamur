// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { autoScrollOnDrag, getDragScrollport } from '../src/drag-auto-scroll'

describe('autoScrollOnDrag: inset', () => {
  let scroller: HTMLElement
  let element: HTMLElement
  beforeEach(() => {
    scroller = document.createElement('div')
    scroller.style.cssText = 'overflow: auto; width: 200px; height: 200px'
    Object.defineProperties(scroller, {
      clientHeight: { value: 200 },
      scrollHeight: { value: 1000 },
      clientWidth: { value: 200 },
      scrollWidth: { value: 200 },
    })
    scroller.getBoundingClientRect = () => new DOMRect(0, 100, 200, 200)
    element = document.createElement('div')
    element.style.height = '1000px'
    scroller.append(element)
    document.body.append(scroller)
    scroller.scrollTop = 500
  })
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('finds the scroll container of each axis', () => {
    expect(getDragScrollport(element, 'block')).toEqual({
      container: scroller,
      start: 100,
      end: 300,
    })
    expect(getDragScrollport(element, 'inline')).toBe(null)
  })

  it('scrolls the nearest rendered ancestor of a slotted drag handle', () => {
    const host = document.createElement('div')
    const shadow = host.attachShadow({ mode: 'open' })
    scroller.append(host)
    host.append(element)
    const inner = document.createElement('div')
    inner.style.overflowX = 'auto'
    Object.defineProperties(inner, {
      clientWidth: { value: 100 },
      scrollWidth: { value: 300 },
    })
    inner.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100)
    inner.append(document.createElement('slot'))
    shadow.append(inner)
    expect(getDragScrollport(element, 'inline')?.container).toBe(inner)
    expect(getDragScrollport(element, 'block')?.container).toBe(scroller)
  })

  it('measures the start edge from what covers it', () => {
    const event = { clientX: 50, clientY: 145 }
    autoScrollOnDrag(element, event, 'block')
    expect(scroller.scrollTop).toBe(500)
    autoScrollOnDrag(element, event, 'block', { inset: { start: 40 } })
    expect(scroller.scrollTop).toBeLessThan(500)
  })

  it('measures the end edge from what covers it', () => {
    const event = { clientX: 50, clientY: 255 }
    autoScrollOnDrag(element, event, 'block')
    expect(scroller.scrollTop).toBe(500)
    autoScrollOnDrag(element, event, 'block', { inset: { end: 40 } })
    expect(scroller.scrollTop).toBeGreaterThan(500)
  })

  it.each([
    { clientY: 199, expected: 488 },
    { clientY: 200, expected: 500 },
    { clientY: 201, expected: 512 },
  ])('uses the nearer edge in a narrow gap at $clientY', ({ clientY, expected }) => {
    autoScrollOnDrag(element, { clientX: 50, clientY }, 'block', { inset: { start: 90, end: 90 } })
    expect(scroller.scrollTop).toBe(expected)
  })

  it('does not scroll when the insets cover the scrollport', () => {
    autoScrollOnDrag(element, { clientX: 50, clientY: 210 }, 'block', {
      inset: { start: 100, end: 100 },
    })
    expect(scroller.scrollTop).toBe(500)
  })
})
