// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { focusAfterRemoval } from '../src/focus-after-removal'
import { focusFirstControl, getFirstControl } from '../src/temporary-focus'

const isRemove = (element: Element) => element.matches('.remove')

const setup = (rows: string[], add = '<button id="add"></button>') => {
  document.body.innerHTML = `<div id="root">${rows
    .map((row, index) => `<div class="row" id="row${index}">${row}</div>`)
    .join('')}${add}</div>`
  const root = document.getElementById('root')!
  return {
    entries: Array.from(root.querySelectorAll<HTMLElement>('.row')),
    add: document.getElementById('add'),
    container: root,
    skip: isRemove,
  }
}
const field = (id: string) => `<button class="remove"></button><input id="${id}">`

afterEach(() => {
  document.body.innerHTML = ''
})

describe('focusAfterRemoval', () => {
  it.each([
    { name: 'the next entry', rows: [field('a'), field('b')], index: 1, id: 'b' },
    {
      name: 'the previous entry after the last',
      rows: [field('a'), field('b')],
      index: 2,
      id: 'b',
    },
    {
      name: 'the previous entry when the next has no control',
      rows: [field('a'), ''],
      index: 1,
      id: 'a',
    },
    {
      name: 'Add when only the skipped controls are left',
      rows: ['<button class="remove"></button>'],
      index: 0,
      id: 'add',
    },
    { name: 'Add when none is left', rows: [], index: 0, id: 'add' },
  ])('focuses $name', ({ rows, index, id }) => {
    const target = focusAfterRemoval({ ...setup(rows), index })
    expect(target?.id).toBe(id)
    expect(document.activeElement).toBe(target)
  })

  it.each([
    { name: 'without Add', add: '' },
    { name: 'with a disabled Add', add: '<button id="add" disabled></button>' },
    { name: 'with a skipped Add', add: '<button id="add" class="remove"></button>' },
  ])('focuses the container $name', ({ add }) => {
    const given = setup([], add)
    expect(focusAfterRemoval({ ...given, index: 0 })).toBe(given.container)
    expect(document.activeElement).toBe(given.container)
    given.container.blur()
    expect(given.container.hasAttribute('tabindex')).toBe(false)
  })

  it('leaves a skipped container unfocused and without a temporary tabindex', () => {
    const given = setup([], '')
    given.container.classList.add('remove')
    expect(focusAfterRemoval({ ...given, index: 0 })).toBeNull()
    expect(document.activeElement).not.toBe(given.container)
    expect(given.container.hasAttribute('tabindex')).toBe(false)
  })

  it('keeps focus in the next entry when its first control redirects focus', () => {
    const given = setup([field('a'), field('b') + '<input id="next">'])
    const next = document.getElementById('next')!
    document.getElementById('b')!.addEventListener('focus', () => next.focus())
    expect(focusAfterRemoval({ ...given, index: 1 })).toBe(next)
    expect(document.activeElement).toBe(next)
  })

  it('passes over a redirect to a skipped remove button', () => {
    const given = setup([field('a'), field('b')])
    const remove = given.entries[0].querySelector('button')!
    document.getElementById('a')!.addEventListener('focus', () => remove.focus())
    expect(focusAfterRemoval({ ...given, index: 0 })?.id).toBe('b')
  })

  it('passes over a hidden entry', () => {
    const given = setup([field('a'), field('b'), field('c')])
    given.entries[1].hidden = true
    expect(focusAfterRemoval({ ...given, index: 1 })?.id).toBe('c')
  })
})

describe('getFirstControl', () => {
  it('is the first control Tab reaches that is not skipped', () => {
    const { entries } = setup([`<input disabled><a>text</a>${field('a')}`])
    expect(getFirstControl(entries[0])?.className).toBe('remove')
    expect(getFirstControl(entries[0], isRemove)?.id).toBe('a')
    expect(getFirstControl(null)).toBe(null)
  })
})

describe('focusFirstControl', () => {
  it('returns the focused field inside a shadow root after a focus redirect', () => {
    const { entries } = setup([field('a') + '<div></div>'])
    const row = entries[0]
    const shadow = row.querySelector('div')!.attachShadow({ mode: 'open' })
    const next = document.createElement('input')
    shadow.append(next)
    document.getElementById('a')!.addEventListener('focus', () => next.focus())
    expect(focusFirstControl(row, isRemove)).toBe(next)
    expect(shadow.activeElement).toBe(next)
    expect(row.hasAttribute('tabindex')).toBe(false)
  })

  it('focuses the first control, else the container', () => {
    const { entries } = setup([field('a'), 'text'])
    expect(focusFirstControl(entries[0], isRemove)?.id).toBe('a')
    expect(focusFirstControl(entries[1])).toBe(entries[1])
    expect(document.activeElement).toBe(entries[1])
  })
})
