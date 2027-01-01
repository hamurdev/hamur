// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { addTemporaryTabIndex, focusWithTabIndex, isFocused } from '../src/temporary-focus'

const add = (html: string) => {
  document.body.innerHTML = html
  return document.body.firstElementChild as HTMLElement
}

describe('addTemporaryTabIndex', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it.each(['0', '-1', '3'])('preserves an existing tabindex of %s on cleanup', (value) => {
    const element = add(`<div tabindex="${value}"></div>`)
    const remove = addTemporaryTabIndex(element)
    expect(element.getAttribute('tabindex')).toBe(value)
    remove()
    expect(element.getAttribute('tabindex')).toBe(value)
  })

  it.each(['0', '-1', '3'])('preserves an existing tabindex of %s on blur', (value) => {
    const element = add(`<div tabindex="${value}"></div>`)
    addTemporaryTabIndex(element)
    element.focus()
    expect(isFocused(element)).toBe(true)
    element.blur()
    expect(element.getAttribute('tabindex')).toBe(value)
  })

  it('preserves a replacement tabindex on explicit cleanup', () => {
    const element = add('<div></div>')
    const remove = addTemporaryTabIndex(element)
    element.setAttribute('tabindex', '0')
    remove()
    expect(element.getAttribute('tabindex')).toBe('0')
  })
})

describe('focusWithTabIndex', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('makes an element focusable until it loses the focus', () => {
    const element = add('<div></div><button></button>')
    expect(focusWithTabIndex(element)).toBe(true)
    expect(isFocused(element)).toBe(true)
    expect(element.getAttribute('tabindex')).toBe('-1')
    document.querySelector('button')!.focus()
    expect(element.hasAttribute('tabindex')).toBe(false)
  })

  it('preserves a tabindex assigned while focused and unregisters cleanup on blur', () => {
    const element = add('<div></div><button></button>')
    expect(focusWithTabIndex(element)).toBe(true)
    element.setAttribute('tabindex', '0')
    document.querySelector('button')!.focus()
    expect(element.getAttribute('tabindex')).toBe('0')

    element.setAttribute('tabindex', '-1')
    element.focus()
    element.blur()
    expect(element.getAttribute('tabindex')).toBe('-1')
  })

  it.each([true, false])('respects redirected native focus (back to the start: %s)', (back) => {
    const button = add('<button></button><input>')
    const input = document.querySelector('input')!
    if (back) input.focus()
    expect(document.activeElement === input).toBe(back)
    button.addEventListener('focus', () => input.focus(), { once: true })
    expect(focusWithTabIndex(button)).toBe(false)
    expect(document.activeElement).toBe(input)
    expect(button.hasAttribute('tabindex')).toBe(false)
  })

  it('leaves an element that takes focus as it is', () => {
    const element = add('<div tabindex="0"></div>')
    expect(focusWithTabIndex(element)).toBe(true)
    element.blur()
    expect(element.getAttribute('tabindex')).toBe('0')
  })

  it('takes the `tabindex` back from an element that cannot have focus', () => {
    const element = add('<div></div>')
    element.remove()
    expect(focusWithTabIndex(element)).toBe(false)
    expect(element.hasAttribute('tabindex')).toBe(false)
  })
})
