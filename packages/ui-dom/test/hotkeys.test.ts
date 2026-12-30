import { describe, expect, it, vi } from 'vitest'
import * as dom from '../src/index'

const api = dom as Record<string, any>

describe('registerHotkey ARIA ownership', () => {
  it('preserves an author shortcut that matches a previously managed value', () => {
    const win = new EventTarget()
    const target = { nodeType: 9, defaultView: win } as unknown as Document
    const attributes = new Map<string, string>()
    const control = {
      getAttribute: (name: string) => attributes.get(name) ?? null,
      setAttribute: (name: string, value: string) => attributes.set(name, value),
      removeAttribute: (name: string) => attributes.delete(name),
    } as unknown as Element
    const name = 'aria-keyshortcuts'
    vi.stubGlobal('window', win)
    try {
      const unregisterK = dom.registerHotkey('K', () => {}, { target, control })
      try {
        expect(control.getAttribute(name)).toBe('K')
        control.setAttribute(name, 'L')
      } finally {
        unregisterK()
      }
      expect(control.getAttribute(name)).toBe('L')

      control.setAttribute(name, 'K')
      const unregisterM = dom.registerHotkey('M', () => {}, { target, control })
      try {
        expect(control.getAttribute(name)).toBe('K')
      } finally {
        unregisterM()
      }
      expect(control.getAttribute(name)).toBe('K')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe.skipIf(api.registerHotkey == null)('registerHotkey without a DOM', () => {
  it('has no DOM globals', () => {
    expect(typeof window).toBe('undefined')
    expect(typeof document).toBe('undefined')
  })

  it.each([
    { name: 'a valid hotkey', hotkey: 'Mod+K' },
    { name: 'an invalid hotkey', hotkey: 'Ctrl+K' },
  ])('returns a function that neither throws nor warns for $name', ({ hotkey }) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})

    const cleanup = api.registerHotkey(hotkey, () => {})

    expect(typeof cleanup).toBe('function')
    expect(() => cleanup()).not.toThrow()
    expect(() => cleanup()).not.toThrow()
    expect(warn).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
    warn.mockRestore()
    error.mockRestore()
  })

  it('does not throw with the options of an element', () => {
    expect(() => api.registerHotkey('Mod+K', () => {}, { control: {} })()).not.toThrow()
  })
})
