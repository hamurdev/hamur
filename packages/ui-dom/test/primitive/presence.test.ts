// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createInstance } from '@hamur/ui-core/primitive/index'
import { presencePrimitive } from '../../src/presence'

const cleanups: (() => void)[] = []

function setup(reopen = false) {
  vi.useFakeTimers()
  const complete = vi.fn()
  const options = {
    present: true,
    keepMounted: true,
    onPresentChangeComplete: complete,
    renderer: {
      hydrating: true,
      flushSync(write: () => void) {
        write()
        if (reopen) change(true)
      },
    },
  }
  const instance = createInstance(presencePrimitive, {
    host: { env: 'browser', document },
    options,
  })
  cleanups.push(() => instance.destroy())
  let commit: () => void
  function attach(element: HTMLElement) {
    const detach = instance.api.attach(element, {
      watchProps(fn) {
        commit = fn
        return () => {}
      },
    })
    cleanups.push(detach)
    return detach
  }
  function change(present: boolean) {
    instance.update({ ...options, present })
    commit()
  }
  const element = document.body.appendChild(document.createElement('div'))
  const detach = attach(element)
  change(false)
  expect(element.hasAttribute('inert')).toBe(true)
  return { element, attach, detach, change, complete, instance, commit: () => commit() }
}

afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
  document.body.replaceChildren()
  vi.useRealTimers()
})

describe('Presence attachment', () => {
  it('removes its inert attribute on detach and on a reversed exit', () => {
    const { element, detach, attach, change } = setup()
    detach()
    expect(element.hasAttribute('inert')).toBe(false)
    attach(element)
    expect(element.hasAttribute('inert')).toBe(true)
    change(true)
    expect(element.hasAttribute('inert')).toBe(false)
  })

  it('preserves inert supplied on a replacement element', () => {
    const { element, attach, change } = setup()
    const replacement = document.createElement('div')
    replacement.setAttribute('inert', '')
    attach(replacement)
    change(true)
    expect(replacement.hasAttribute('inert')).toBe(true)
    expect(element.hasAttribute('inert')).toBe(false)
  })

  it('ignores a stale detach for the same element', () => {
    const { element, attach, detach, change } = setup()
    attach(element)
    detach()
    expect(element.hasAttribute('inert')).toBe(true)
    change(true)
    expect(element.hasAttribute('inert')).toBe(false)
  })

  it('releases the element on destruction and ignores later commits', async () => {
    const { element, instance, commit } = setup()
    instance.destroy()
    await Promise.resolve()
    expect(element.hasAttribute('inert')).toBe(false)
    commit()
    expect(element.hasAttribute('inert')).toBe(false)
  })

  it('restores inert removed during an exit', () => {
    const { element, change } = setup()
    element.removeAttribute('inert')
    change(false)
    expect(element.hasAttribute('inert')).toBe(true)
  })

  it('completes the new enter when flushSync reopens during exit', async () => {
    const { complete } = setup(true)
    await vi.advanceTimersByTimeAsync(200)
    expect(complete.mock.calls).toEqual([[true]])
  })
})
