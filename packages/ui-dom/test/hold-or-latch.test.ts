// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HOLD_OR_LATCH_DELAY } from '@hamur/ui-core'
import { HoldOrLatchController } from '../src/hold-or-latch'

const pointer = (type: string, target: EventTarget, init: PointerEventInit = {}) =>
  target.dispatchEvent(
    new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, ...init }),
  )

describe('HoldOrLatchController', () => {
  let button: HTMLButtonElement
  let other: HTMLButtonElement
  let controller: HoldOrLatchController
  let params: {
    enabled: boolean
    canStart: boolean
    active: boolean
    onStart: ReturnType<typeof vi.fn>
    onEnd: ReturnType<typeof vi.fn>
    onMove: ReturnType<typeof vi.fn>
  }
  beforeEach(() => {
    vi.useFakeTimers()
    button = document.body.appendChild(document.createElement('button'))
    other = document.body.appendChild(document.createElement('button'))
    params = {
      enabled: true,
      canStart: true,
      active: true,
      onStart: vi.fn(),
      onEnd: vi.fn(),
      onMove: vi.fn(),
    }
    const interruptions = {
      pointercancel: 'abort',
      lostpointercapture: 'stop',
      blur: 'latch',
      escape: 'stop',
    } as const
    controller = new HoldOrLatchController(() => ({ ...params, interruptions }) as never)
    button.addEventListener('pointerdown', (event) => controller.pointerDown(event, button))
    button.addEventListener('keydown', (event) => controller.keyDown(event, button))
  })
  afterEach(() => {
    controller.dispose()
    document.body.innerHTML = ''
    vi.useRealTimers()
  })

  const key = (type: string, name: string, init: KeyboardEventInit = {}, target = button) =>
    target.dispatchEvent(
      new KeyboardEvent(type, { bubbles: true, cancelable: true, key: name, ...init }),
    )
  const click = (detail: number) => controller.click(new MouseEvent('click', { detail }))

  it('starts on the press and stops on a release after the delay', () => {
    pointer('pointerdown', button)
    expect(params.onStart).toHaveBeenCalledTimes(1)
    expect(controller.isHeld()).toBe(true)
    vi.advanceTimersByTime(HOLD_OR_LATCH_DELAY)
    pointer('pointerup', document)
    expect(params.onEnd.mock.calls.map((call) => call.slice(0, 2))).toEqual([['stop', 'release']])
    expect(controller.isHeld()).toBe(false)
    pointer('pointerup', document)
    expect(params.onEnd).toHaveBeenCalledTimes(1)
  })

  it('latches on a sooner release and swallows only its own click', () => {
    pointer('pointerdown', button)
    vi.advanceTimersByTime(HOLD_OR_LATCH_DELAY - 1)
    pointer('pointerup', document)
    expect(params.onEnd.mock.calls[0]!.slice(0, 2)).toEqual(['latch', 'release'])
    expect(click(1)).toBe(false)
    expect(click(1)).toBe(true)
  })

  it('lets a click with no press behind it toggle, even after a press', () => {
    expect(click(0)).toBe(true)
    pointer('pointerdown', button)
    pointer('pointerup', document)
    expect(click(0)).toBe(true)
  })

  it('preserves pointer click suppression across a zero-detail click during a hold', () => {
    pointer('pointerdown', button)
    expect(click(0)).toBe(true)
    pointer('pointerup', document)
    expect(click(1)).toBe(false)
    expect(click(1)).toBe(true)
  })

  it('preserves pointer click suppression across a zero-detail click after release', () => {
    pointer('pointerdown', button)
    pointer('pointerup', document)
    expect(click(0)).toBe(true)
    expect(click(1)).toBe(false)
    expect(click(1)).toBe(true)
  })

  it('leaves a press that cannot start to its click', () => {
    params.canStart = false
    pointer('pointerdown', button)
    expect(params.onStart).not.toHaveBeenCalled()
    expect(click(1)).toBe(true)
    expect(key('keydown', 'Enter')).toBe(true)
  })

  it('ignores another button, another pointer and a disabled hold', () => {
    pointer('pointerdown', button, { button: 2 })
    expect(params.onStart).not.toHaveBeenCalled()
    pointer('pointerdown', button)
    pointer('pointerup', document, { pointerId: 2 })
    pointer('pointermove', document, { pointerId: 2 })
    expect(controller.isHeld()).toBe(true)
    expect(params.onMove).not.toHaveBeenCalled()
    controller.drop()
    params.enabled = false
    pointer('pointerdown', button)
    expect(params.onStart).toHaveBeenCalledTimes(1)
  })

  it.each([0, 2])('keeps the first hold when a second pointer presses button %s', (which) => {
    pointer('pointerdown', button)
    pointer('pointerdown', button, { pointerId: 2, button: which })
    pointer('pointerup', button, { pointerId: 2, button: which })
    if (which === 0) {
      expect(controller.click(new PointerEvent('click', { detail: 1, pointerId: 2 }))).toBe(false)
    }
    expect(controller.isHeld()).toBe(true)
    expect(params.onStart).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(HOLD_OR_LATCH_DELAY)
    pointer('pointerup', button)
    expect(params.onEnd.mock.calls[0].slice(0, 2)).toEqual(['stop', 'release'])
    expect(controller.click(new PointerEvent('click', { detail: 1, pointerId: 1 }))).toBe(false)
    expect(click(1)).toBe(true)
  })

  it('ignores a competing press released after the original hold', () => {
    pointer('pointerdown', button)
    pointer('pointerdown', button, { pointerId: 2 })
    vi.advanceTimersByTime(HOLD_OR_LATCH_DELAY)
    pointer('pointerup', button)
    expect(controller.click(new PointerEvent('click', { detail: 1, pointerId: 1 }))).toBe(false)
    pointer('pointerup', button, { pointerId: 2 })
    expect(controller.click(new PointerEvent('click', { detail: 1, pointerId: 2 }))).toBe(false)
    expect(params.onStart).toHaveBeenCalledTimes(1)
    expect(params.onEnd.mock.calls.map((call) => call.slice(0, 2))).toEqual([['stop', 'release']])
    expect(click(0)).toBe(true)
  })

  it.each(['pointercancel', 'pointerup', 'blur', 'dispose', 'reuse'])(
    'releases the competing pointer after %s',
    (cause) => {
      pointer('pointerdown', button)
      pointer('pointerdown', button, { pointerId: 2 })
      pointer('pointerup', button)
      expect(click(1)).toBe(false)
      if (cause === 'dispose') controller.dispose()
      else if (cause === 'blur') window.dispatchEvent(new Event('blur'))
      else if (cause === 'reuse') {
        params.canStart = false
        pointer('pointerdown', button, { pointerId: 2 })
      } else {
        pointer(cause, document, { pointerId: 2 })
        if (cause === 'pointerup') vi.advanceTimersByTime(0)
      }
      expect(controller.click(new PointerEvent('click', { detail: 1, pointerId: 2 }))).toBe(true)
    },
  )

  it('leaves a later press to its own mouse click after a lock', () => {
    pointer('pointerdown', button)
    controller.drop()
    params.canStart = false
    pointer('pointerdown', button, { pointerId: 2 })
    pointer('pointerup', button, { pointerId: 2 })
    expect(click(1)).toBe(true)
    pointer('pointerup', button)
    expect(controller.click(new PointerEvent('click', { detail: 1, pointerId: 1 }))).toBe(false)
  })

  it('allows the context menu during a keyboard hold', () => {
    key('keydown', ' ')
    expect(controller.isHeld()).toBe(true)
    expect(pointer('contextmenu', button)).toBe(true)
  })

  it('only ends an Enter hold when the initiating key is released', () => {
    key('keydown', 'Enter', { code: 'Enter' })
    key('keydown', 'Enter', { code: 'NumpadEnter' })
    expect(key('keyup', 'Enter', { code: 'NumpadEnter' })).toBe(true)
    expect(controller.isHeld()).toBe(true)
    expect(key('keyup', 'Enter', { code: 'Enter' })).toBe(false)
    expect(controller.isHeld()).toBe(false)
    expect(params.onEnd).toHaveBeenCalledTimes(1)
  })

  it('does not consume the release click for a different pointer', () => {
    pointer('pointerdown', button)
    pointer('pointerup', button)
    expect(controller.click(new PointerEvent('click', { detail: 1, pointerId: 2 }))).toBe(true)
    expect(controller.click(new PointerEvent('click', { detail: 1, pointerId: 1 }))).toBe(false)
  })

  it('preserves suppression across a mouse click while the pointer is still held', () => {
    pointer('pointerdown', button)
    expect(click(1)).toBe(false)
    pointer('pointerup', button)
    expect(click(1)).toBe(false)
    expect(click(1)).toBe(true)
  })

  it('allows the context menu on other elements during a hold', () => {
    pointer('pointerdown', button)
    expect(pointer('contextmenu', other)).toBe(true)
    expect(pointer('contextmenu', button)).toBe(false)
  })

  it('ends a canceled hold before the target stops propagation', () => {
    pointer('pointerdown', button)
    button.addEventListener('pointercancel', (event) => event.stopPropagation())
    pointer('pointercancel', button)
    expect(controller.isHeld()).toBe(false)
    expect(params.onEnd.mock.calls[0].slice(0, 2)).toEqual(['abort', 'pointercancel'])
    expect(click(1)).toBe(true)
  })

  it('gives the movement since the press', () => {
    pointer('pointerdown', button, { clientX: 100, clientY: 50 })
    pointer('pointermove', document, { clientX: 70, clientY: 60 })
    expect(params.onMove.mock.calls[0]!.slice(0, 2)).toEqual([-30, 10])
  })

  it('keeps the hold when a descendant loses pointer capture', () => {
    const child = button.appendChild(document.createElement('span'))
    pointer('pointerdown', button)
    pointer('lostpointercapture', child)
    expect(controller.isHeld()).toBe(true)
    expect(params.onEnd).not.toHaveBeenCalled()
    pointer('lostpointercapture', button)
    expect(controller.isHeld()).toBe(false)
    expect(params.onEnd.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      ['stop', 'lostpointercapture'],
    ])
  })

  it('does what the component says for an interruption', () => {
    pointer('pointerdown', button)
    pointer('pointercancel', document)
    pointer('pointerdown', button)
    pointer('lostpointercapture', button)
    pointer('pointerdown', button)
    window.dispatchEvent(new Event('blur'))
    pointer('pointerdown', button)
    expect(controller.end('escape')).toBe(true)
    expect(controller.end('escape')).toBe(false)
    expect(params.onEnd.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      ['abort', 'pointercancel'],
      ['stop', 'lostpointercapture'],
      ['latch', 'blur'],
      ['stop', 'escape'],
    ])
  })

  it('holds with a key, ignores its repeats and keeps its release from clicking', () => {
    expect(key('keydown', ' ')).toBe(false)
    expect(key('keydown', ' ', { repeat: true })).toBe(false)
    expect(params.onStart).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(HOLD_OR_LATCH_DELAY + 100)
    key('keyup', 'a')
    expect(controller.isHeld()).toBe(true)
    expect(key('keyup', ' ', {}, other)).toBe(false)
    expect(params.onEnd.mock.calls[0]!.slice(0, 2)).toEqual(['stop', 'release'])
    expect(key('keyup', ' ', {}, other)).toBe(true)
  })

  it('leaves the next key alone once the window lost the one that was down', () => {
    button.focus()
    key('keydown', ' ')
    button.blur()
    window.dispatchEvent(new Event('blur'))
    expect(params.onEnd).toHaveBeenCalledTimes(1)
    expect(key('keydown', ' ', {}, other)).toBe(true)
    expect(key('keyup', ' ', {}, other)).toBe(true)
  })

  it('ends a key hold when focus leaves the button, and a composing key starts none', () => {
    key('keydown', 'Enter', { keyCode: 229 })
    key('keydown', 'Enter', { isComposing: true })
    expect(params.onStart).not.toHaveBeenCalled()
    button.focus()
    key('keydown', 'Enter')
    other.focus()
    expect(params.onEnd.mock.calls[0]!.slice(0, 2)).toEqual(['latch', 'blur'])
  })

  it('keeps the context menu closed only while held', () => {
    expect(pointer('contextmenu', button)).toBe(true)
    pointer('pointerdown', button)
    expect(pointer('contextmenu', button)).toBe(false)
    controller.dispose()
    expect(pointer('contextmenu', button)).toBe(true)
    pointer('pointerup', document)
    expect(params.onEnd).not.toHaveBeenCalled()
  })
})
