import { describe, expect, it } from 'vitest'
import { getSkipNavLinkHref, getSkipNavLinkProps, isSkipNavLinkActivation } from '../src/index'
import { visuallyHiddenStyle } from '../src/visually-hidden'

const PLAIN = {
  button: 0,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  defaultPrevented: false,
}

describe('getSkipNavLinkHref', () => {
  it('prefixes the id with a hash and does not encode it', () => {
    expect(getSkipNavLinkHref('main-content')).toBe('#main-content')
    expect(getSkipNavLinkHref('a b')).toBe('#a b')
  })
})

describe('getSkipNavLinkProps', () => {
  it('returns the href and the visually hidden style while not revealed', () => {
    const props = getSkipNavLinkProps({ targetId: 'content', revealed: false })

    expect(props.href).toBe('#content')
    expect(props.style).toBe(visuallyHiddenStyle)
    expect('data-revealed' in props).toBe(false)
  })

  it('returns the href and data-revealed and no style while revealed', () => {
    const props = getSkipNavLinkProps({ targetId: 'content', revealed: true })

    expect(props.href).toBe('#content')
    expect(props['data-revealed']).toBe('')
    expect('style' in props).toBe(false)
  })
})

describe('isSkipNavLinkActivation', () => {
  it('is true for a plain primary click', () => {
    expect(isSkipNavLinkActivation(PLAIN)).toBe(true)
  })

  it.each([
    { name: 'Ctrl', init: { ctrlKey: true } },
    { name: 'Meta', init: { metaKey: true } },
    { name: 'Shift', init: { shiftKey: true } },
    { name: 'Alt', init: { altKey: true } },
    { name: 'the middle button', init: { button: 1 } },
    { name: 'the secondary button', init: { button: 2 } },
    { name: 'a prevented default', init: { defaultPrevented: true } },
  ])('is false for $name', ({ init }) => {
    expect(isSkipNavLinkActivation({ ...PLAIN, ...init })).toBe(false)
  })
})
