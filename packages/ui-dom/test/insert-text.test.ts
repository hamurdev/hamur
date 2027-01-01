// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { insertText } from '../src/insert-text'

const isJSDOM = /jsdom/.test(navigator.userAgent)

function field(value: string, tag: 'textarea' | 'input' = 'textarea') {
  const element = document.createElement(tag)
  element.value = value
  document.body.append(element)
  const events: InputEvent[] = []
  element.addEventListener('input', (event) => events.push(event as InputEvent))
  return { element, events }
}

describe('insertText', () => {
  afterEach(() => {
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  it.each(['textarea', 'input'] as const)('types at the caret of a %s and focuses it', (tag) => {
    const { element, events } = field('ac', tag)
    expect(document.activeElement).not.toBe(element)
    insertText(element, 'b', 1, 1)
    expect(document.activeElement).toBe(element)
    expect(element.value).toBe('abc')
    expect(element.selectionStart).toBe(2)
    expect(element.selectionEnd).toBe(2)
    expect(events.map((event) => event.inputType)).toEqual(['insertText'])
  })

  it.each(['textarea', 'input'] as const)(
    'dispatches one fallback input event across the shadow boundary of a %s',
    (tag) => {
      const { element, events } = field('ac', tag)
      const host = document.createElement('div')
      document.body.append(host)
      host.attachShadow({ mode: 'open' }).append(element)
      const onHost = vi.fn()
      const onDocument = vi.fn()
      host.addEventListener('input', onHost)
      document.addEventListener('input', onDocument)
      const descriptor = Object.getOwnPropertyDescriptor(document, 'execCommand')
      const execCommand = vi.fn(() => false)
      try {
        Object.defineProperty(document, 'execCommand', { configurable: true, value: execCommand })
        insertText(element, 'b', 1, 1)
        expect(execCommand).toHaveBeenCalledWith('insertText', false, 'b')
        expect(element.value).toBe('abc')
        expect(events).toHaveLength(1)
        expect(events[0]).toMatchObject({ composed: true, inputType: 'insertText', data: 'b' })
        expect(onHost).toHaveBeenCalledTimes(1)
        expect(onHost.mock.calls[0][0]).toBe(events[0])
        expect(onDocument).toHaveBeenCalledTimes(1)
        expect(onDocument.mock.calls[0][0]).toBe(events[0])
      } finally {
        document.removeEventListener('input', onDocument)
        if (descriptor) Object.defineProperty(document, 'execCommand', descriptor)
        else Reflect.deleteProperty(document, 'execCommand')
      }
    },
  )

  it('replaces the range', () => {
    const { element, events } = field('hello world')
    insertText(element, 'there', 6, 11)
    expect(element.value).toBe('hello there')
    expect(events).toHaveLength(1)
  })

  it('deletes the range for an empty text, and nothing when it is empty', () => {
    const { element, events } = field('hello world')
    const other = field('other')
    other.element.focus()
    insertText(element, '', 5, 5)
    expect(document.activeElement).toBe(other.element)
    expect(element.value).toBe('hello world')
    expect(events).toHaveLength(0)
    insertText(element, '', 5, 11)
    expect(element.value).toBe('hello')
    expect(events).toHaveLength(1)
  })

  it.each(['disabled', 'readOnly'] as const)('does not focus or edit a %s control', (state) => {
    const other = field('other')
    const { element, events } = field('abc', 'input')
    element.setSelectionRange(2, 3)
    element[state] = true
    other.element.focus()
    insertText(element, 'X', 1, 1)
    expect(document.activeElement).toBe(other.element)
    expect(element.value).toBe('abc')
    expect([element.selectionStart, element.selectionEnd]).toEqual([2, 3])
    expect(events).toHaveLength(0)
  })

  it('does not edit either control when a focus handler redirects focus', () => {
    const other = field('other', 'input')
    const { element, events } = field('abc')
    element.addEventListener('focus', () => other.element.focus())
    insertText(element, 'X', 1, 1)
    expect(document.activeElement).toBe(other.element)
    expect(other.element.value).toBe('other')
    expect(element.value).toBe('abc')
    expect([...events, ...other.events]).toHaveLength(0)
  })

  it.skipIf(isJSDOM)('skips the fallback when the native command moves focus', () => {
    const other = field('other')
    const { element, events } = field('abc')
    vi.spyOn(document, 'execCommand').mockImplementation(() => {
      other.element.focus()
      return false
    })
    insertText(element, 'X', 1, 1)
    expect(document.activeElement).toBe(other.element)
    expect(element.value).toBe('abc')
    expect(events).toHaveLength(0)
  })

  it('rechecks editability after focus', () => {
    const { element, events } = field('abc')
    element.addEventListener('focus', () => {
      element.readOnly = true
    })
    insertText(element, 'X', 1, 1)
    expect(element.readOnly).toBe(true)
    expect(element.value).toBe('abc')
    expect(events).toHaveLength(0)
  })

  it.each([
    [4, 5],
    [2, 1],
  ])('does not backspace when offsets %i and %i collapse', (start, end) => {
    const { element, events } = field('abc')
    insertText(element, '', start, end)
    expect(element.value).toBe('abc')
    expect(events).toHaveLength(0)
  })

  it('inserts in a closed shadow root', () => {
    const { element, events } = field('ac')
    const host = document.createElement('div')
    document.body.append(host)
    host.attachShadow({ mode: 'closed' }).append(element)
    insertText(element, 'b', 1, 1)
    expect(element.value).toBe('abc')
    expect(events).toHaveLength(1)
  })

  it.runIf(isJSDOM)('writes the input type it is given where the browser cannot type', () => {
    const { element, events } = field('a')
    insertText(element, 'b', 1, 1, 'insertReplacementText')
    expect(element.value).toBe('ab')
    expect(events[0]).toMatchObject({ inputType: 'insertReplacementText', data: 'b' })
  })

  it.skipIf(isJSDOM)('is taken back by undo, text with line breaks too', () => {
    const { element } = field('')
    element.focus()
    document.execCommand('insertText', false, 'Dear')
    insertText(element, ' all,\n\nthank you', 4, 4)
    expect(element.value).toBe('Dear all,\n\nthank you')
    document.execCommand('undo')
    expect(element.value).toBe('Dear')
  })
})
