// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createInstance } from '@hamur/ui-core/primitive/index'
import { reset } from '@hamur/ui-utils/warn'
import { announce, liveAnnouncerPrimitive } from '../../src/live-announcer'

const cleanups: (() => void)[] = []

function mount(parent = document.body) {
  const instance = createInstance(liveAnnouncerPrimitive, { host: { env: 'browser', document } })
  const root = parent.appendChild(document.createElement('div'))
  const polite = root.appendChild(document.createElement('div'))
  const assertive = root.appendChild(document.createElement('div'))
  const { attach } = instance.api
  cleanups.push(
    () => instance.destroy(),
    () => root.remove(),
    attach('root', root),
  )
  const detach = attach('polite', polite)
  cleanups.push(detach, attach('assertive', assertive))
  return { root, polite, assertive, detach, attach }
}

beforeEach(() => {
  reset()
  vi.useFakeTimers()
})
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('LiveAnnouncer registration', () => {
  it.each(['same', 'replacement'])('ignores a stale detach for the %s node', async (kind) => {
    const { root, polite, detach, attach } = mount()
    const node = kind === 'same' ? polite : root.appendChild(document.createElement('div'))
    cleanups.push(attach('polite', node))
    detach()
    announce('Saved')
    await vi.advanceTimersByTimeAsync(200)
    expect(node.textContent).toBe('Saved')
  })

  it.each(['root', 'polite', 'assertive'] as const)(
    'preserves both pending queues and the original mount deadline when rebinding %s',
    async (slot) => {
      const mounted = mount()
      announce('Saved')
      announce('Failed', { politeness: 'assertive' })
      await vi.advanceTimersByTimeAsync(100)
      cleanups.push(mounted.attach(slot, mounted[slot]))
      if (slot === 'polite') mounted.detach()

      await vi.advanceTimersByTimeAsync(99)
      expect(mounted.polite.textContent).toBe('')
      expect(mounted.assertive.textContent).toBe('')
      await vi.advanceTimersByTimeAsync(1)
      expect(mounted.polite.textContent).toBe('Saved')
      expect(mounted.assertive.textContent).toBe('Failed')
    },
  )

  it.each(['root', 'polite', 'assertive'] as const)(
    'preserves both original clear deadlines when rebinding %s',
    async (slot) => {
      const mounted = mount()
      announce('Saved')
      announce('Failed', { politeness: 'assertive' })
      await vi.advanceTimersByTimeAsync(200)
      expect(mounted.polite.textContent).toBe('Saved')
      expect(mounted.assertive.textContent).toBe('Failed')

      await vi.advanceTimersByTimeAsync(1000)
      cleanups.push(mounted.attach(slot, mounted[slot]))
      await vi.advanceTimersByTimeAsync(5999)
      expect(mounted.polite.textContent).toBe('Saved')
      expect(mounted.assertive.textContent).toBe('Failed')
      await vi.advanceTimersByTimeAsync(1)
      expect(mounted.polite.textContent).toBe('')
      expect(mounted.assertive.textContent).toBe('')
    },
  )

  it.each(['inert', 'hidden', 'aria-hidden'])(
    'moves held assertive messages out of a subtree that becomes %s',
    async (attribute) => {
      const fallback = mount()
      const current = mount()
      announce('First', { politeness: 'assertive' })
      announce('Second', { politeness: 'assertive' })
      current.root.setAttribute(attribute, 'true')
      await vi.advanceTimersByTimeAsync(200)
      expect(current.assertive.textContent).toBe('')
      expect(fallback.polite.textContent).toBe('')
      expect(Array.from(fallback.assertive.children, (node) => node.textContent)).toEqual([
        'First',
        'Second',
      ])
    },
  )

  it('respects the mount delay of the fallback and preserves call order', async () => {
    const original = mount()
    announce('First')
    await vi.advanceTimersByTimeAsync(100)
    const fallback = mount()
    original.polite.hidden = true
    announce('Second')
    await vi.advanceTimersByTimeAsync(199)
    expect(original.polite.textContent).toBe('')
    expect(fallback.polite.textContent).toBe('')
    await vi.advanceTimersByTimeAsync(1)
    expect(fallback.polite.textContent).toBe('FirstSecond')
  })

  it('keeps call order when the fallback is ready before the hidden region', async () => {
    const fallback = mount()
    await vi.advanceTimersByTimeAsync(200)
    const current = mount()
    announce('First')
    current.polite.hidden = true
    announce('Second')
    await vi.advanceTimersByTimeAsync(0)
    expect(fallback.polite.textContent).toBe('FirstSecond')
    current.polite.hidden = false
    await vi.advanceTimersByTimeAsync(200)
    expect(current.polite.textContent).toBe('')
    expect(fallback.polite.textContent).toBe('FirstSecond')
  })

  it.each(['display: none', 'visibility: hidden'])(
    'routes both priorities away from an ancestor with %s',
    async (style) => {
      const fallback = mount()
      const current = mount()
      current.root.style.cssText = style
      announce('Saved')
      announce('Warning', { politeness: 'assertive' })
      await vi.advanceTimersByTimeAsync(200)
      expect(fallback.polite.textContent).toBe('Saved')
      expect(fallback.assertive.textContent).toBe('Warning')
      expect(current.root.textContent).toBe('')
    },
  )

  it('keeps the previous clear deadline when a fallback collects the next batch', async () => {
    const fallback = mount()
    const current = mount()
    announce('Saved')
    await vi.advanceTimersByTimeAsync(200)
    expect(current.polite.textContent).toBe('Saved')

    await vi.advanceTimersByTimeAsync(1000)
    current.root.hidden = true
    announce('First')
    current.root.hidden = false
    announce('Second')
    current.root.hidden = true
    await vi.advanceTimersByTimeAsync(0)
    expect(fallback.polite.textContent).toBe('FirstSecond')
    current.root.hidden = false

    await vi.advanceTimersByTimeAsync(5999)
    expect(current.polite.textContent).toBe('Saved')
    await vi.advanceTimersByTimeAsync(1)
    expect(current.polite.textContent).toBe('')
    expect(fallback.polite.textContent).toBe('FirstSecond')
    announce('Saved')
    await vi.advanceTimersByTimeAsync(0)
    expect(current.polite.textContent).toBe('Saved')
  })

  it('clears stale speech from the surviving region when its sibling changes', async () => {
    const { attach, root, polite } = mount()
    announce('Saved')
    await vi.advanceTimersByTimeAsync(200)
    expect(polite.textContent).toBe('Saved')
    cleanups.push(attach('assertive', root.appendChild(document.createElement('div'))))
    await vi.advanceTimersByTimeAsync(7000)
    expect(polite.textContent).toBe('')
  })

  it('distinguishes hidden regions from missing announcers', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { root } = mount()
    root.hidden = true
    announce('Hidden')
    announce('Still hidden')
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0][0]).toContain('no accessible live region')
  })
})
