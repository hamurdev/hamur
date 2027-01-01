// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { clearSelectionWithin, shouldIgnoreSwipeForTextSelection } from '../src/swipe-selection'

const render = () => {
  document.body.innerHTML = '<div><p>Inside</p><input value="Typed"></div><p>Outside</p>'
  const box = document.querySelector('div')!
  return { box, inside: box.querySelector('p')!, outside: document.body.lastElementChild! }
}
const select = (element: Element) => window.getSelection()!.selectAllChildren(element)

describe('swipe selection', () => {
  afterEach(() => {
    window.getSelection()!.removeAllRanges()
    document.body.innerHTML = ''
  })

  it('ignores a swipe over selected text of the element', () => {
    const { box, inside } = render()
    expect(shouldIgnoreSwipeForTextSelection(document, box)).toBe(false)
    select(inside)
    expect(shouldIgnoreSwipeForTextSelection(document, box)).toBe(true)
  })

  it('ignores a swipe over selected text of a focused input', () => {
    const { box } = render()
    const input = box.querySelector('input')!
    input.focus()
    input.setSelectionRange(1, 1)
    expect(shouldIgnoreSwipeForTextSelection(document, box)).toBe(false)
    input.setSelectionRange(1, 3)
    expect(shouldIgnoreSwipeForTextSelection(document, box)).toBe(true)
  })

  describe.each(['input', 'textarea'] as const)('focused %s', (tagName) => {
    const focusControl = (parent: HTMLElement) => {
      const control = document.createElement(tagName)
      control.value = 'Typed'
      parent.appendChild(control)
      control.focus()
      return control
    }

    it('collapses an internal selection at its end and preserves focus', () => {
      const { box } = render()
      const control = focusControl(box)
      control.setSelectionRange(1, 3)
      expect(shouldIgnoreSwipeForTextSelection(document, box)).toBe(true)

      clearSelectionWithin(box)

      expect(control.selectionStart).toBe(3)
      expect(control.selectionEnd).toBe(3)
      expect(document.activeElement).toBe(control)
      expect(shouldIgnoreSwipeForTextSelection(document, box)).toBe(false)
    })

    it('preserves an existing caret position', () => {
      const { box } = render()
      const control = focusControl(box)
      control.setSelectionRange(1, 1)

      clearSelectionWithin(box)

      expect(control.selectionStart).toBe(1)
      expect(control.selectionEnd).toBe(1)
      expect(document.activeElement).toBe(control)
    })

    it('preserves a selection outside the element', () => {
      const { box } = render()
      const control = focusControl(document.body)
      control.setSelectionRange(1, 3)

      clearSelectionWithin(box)

      expect(control.selectionStart).toBe(1)
      expect(control.selectionEnd).toBe(3)
      expect(document.activeElement).toBe(control)
      expect(shouldIgnoreSwipeForTextSelection(document, box)).toBe(false)
    })
  })

  it.skipIf(!/Firefox/.test(navigator.userAgent))(
    'keeps unrelated ranges in a multi-range selection',
    () => {
      const { box, inside, outside } = render()
      const selection = window.getSelection()!
      select(outside)
      const range = document.createRange()
      range.selectNodeContents(inside)
      selection.addRange(range)
      expect(selection.rangeCount).toBe(2)
      clearSelectionWithin(box)
      expect(selection.rangeCount).toBe(1)
      expect(selection.toString()).toBe('Outside')
    },
  )

  it('clears only a selection of the element', () => {
    const { box, inside, outside } = render()
    select(outside)
    clearSelectionWithin(box)
    expect(window.getSelection()!.toString()).toBe('Outside')
    select(inside)
    clearSelectionWithin(box)
    expect(window.getSelection()!.toString()).toBe('')
  })
})
