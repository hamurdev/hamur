import { afterEach, describe, expect, it, vi } from 'vitest'
import { createInstance } from '@hamur/ui-core/primitive/index'
import {
  announcementBannerItemPrimitive,
  announcementBannerPrimitive,
} from '../src/announcement-banner'

const KEY = 'announcement-banner-browser'
const ITEMS = [{ value: 'outage', priority: 1 }, { value: 'release' }]

describe.skipIf(typeof document === 'undefined')('announcement banner in a browser', () => {
  const unmounts: (() => void)[] = []

  async function render(storage: 'local' | 'cookie' = 'local', onDismissedChange = vi.fn()) {
    const { mount } = await import('./primitive/mount')
    const instance = createInstance(announcementBannerPrimitive, {
      host: { env: 'browser' },
      options: { items: ITEMS, storageKey: KEY, storage, onDismissedChange } as never,
    })
    const part = (...args: Parameters<typeof mount>) => {
      const mounted = mount(...args)
      unmounts.unshift(mounted.unmount)
      return mounted.element
    }
    const root = part(instance, 'root', { tag: 'div' })
    const region = part(instance, 'region', { tag: 'section', container: () => root })
    const parts = ITEMS.map(({ value }) => {
      const item = createInstance(announcementBannerItemPrimitive, {
        host: { env: 'browser' },
        options: { value, root: instance } as never,
      })
      const element = part(item, 'root', { tag: 'div', container: () => region })
      element.className = 'message'
      const close = part(item, 'close', { tag: 'button', container: () => element })
      close.textContent = 'x'
      return { element, close }
    })
    instance.hydrated()
    instance.commit()
    const shown = () => parts.filter(({ element }) => element.checkVisibility()).length
    return { parts, region, shown, onDismissedChange }
  }

  afterEach(() => {
    for (const unmount of unmounts.splice(0)) unmount()
    document.body.innerHTML = ''
    document.head.querySelector('#motion')?.remove()
    localStorage.removeItem(KEY)
    document.cookie = `${KEY}=; path=/; max-age=0`
  })

  it('moves focus to the next message, then past the banner', async () => {
    const { parts } = await render()
    const after = document.createElement('button')
    document.body.append(after)
    parts[0]!.close.focus()
    parts[0]!.close.click()
    expect(document.activeElement).toBe(parts[1]!.element)
    parts[1]!.close.focus()
    parts[1]!.close.click()
    expect(document.activeElement).toBe(after)
  })

  it.each([
    { target: 'the new message', moved: false, early: false },
    { target: 'the control the reader moved to', moved: true, early: false },
    { target: 'the origin after two immediate dismissals', moved: false, early: true },
    { target: 'the chosen control after two immediate dismissals', moved: true, early: true },
  ])('leaves focus on $target after an initially hidden entry', async ({ moved, early }) => {
    const style = document.createElement('style')
    style.id = 'motion'
    style.textContent = '.message[data-starting-style]{visibility:hidden}'
    document.head.append(style)
    const { parts } = await render()
    const after = document.createElement('button')
    document.body.append(after)
    const before = document.createElement('button')
    document.body.prepend(before)
    before.focus()
    const next = parts[1]!.element
    parts[0]!.close.focus()
    expect(document.activeElement).toBe(parts[0]!.close)
    parts[0]!.close.click()
    expect(getComputedStyle(next).visibility).toBe('hidden')
    if (moved) after.focus()
    if (!early) {
      await vi.waitFor(() => expect(getComputedStyle(next).visibility).toBe('visible'))
      expect(document.activeElement).toBe(moved ? after : next)
    }
    parts[1]!.close.click()
    expect(document.activeElement).toBe(moved ? after : before)
  })

  it.each([
    { target: 'the origin', moved: false },
    { target: 'the chosen control', moved: true },
  ])('leaves focus on $target if the next message stays hidden', async ({ moved }) => {
    const { parts } = await render()
    const before = document.createElement('button')
    const after = document.createElement('button')
    document.body.prepend(before)
    document.body.append(after)
    before.focus()
    const next = parts[1]!.element
    next.style.visibility = 'hidden'
    parts[0]!.close.focus()
    expect(document.activeElement).toBe(parts[0]!.close)
    parts[0]!.close.click()
    expect(next.hasAttribute('data-starting-style')).toBe(true)
    if (moved) after.focus()
    await vi.waitFor(() => expect(next.hasAttribute('data-starting-style')).toBe(false))
    expect(document.activeElement).toBe(moved ? after : before)
  })

  it('keeps a leaving message for its transition, and focus on the next one', async () => {
    const style = document.createElement('style')
    style.id = 'motion'
    style.textContent =
      '.message{opacity:1;transition:opacity 100ms}.message[data-starting-style],.message[data-ending-style]{opacity:0}'
    document.head.append(style)
    const { parts, region, shown } = await render()
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    parts[0]!.close.focus()
    parts[0]!.close.click()
    expect(shown()).toBe(2)
    expect(parts[0]!.element.hasAttribute('data-ending-style')).toBe(true)
    expect(document.activeElement).toBe(parts[1]!.element)
    await vi.waitFor(() => expect(parts[0]!.element.hidden).toBe(true))
    await vi.waitFor(() => expect(getComputedStyle(parts[1]!.element).opacity).toBe('1'))
    expect(document.activeElement).toBe(parts[1]!.element)
    parts[1]!.close.click()
    expect(region.hidden).toBe(false)
    await vi.waitFor(() => expect(region.hidden).toBe(true))
  })

  it('takes a dismissal stored by another document', async () => {
    const { parts, onDismissedChange } = await render()
    const frame = document.createElement('iframe')
    document.body.append(frame)
    frame.contentWindow!.localStorage.setItem(KEY, '["outage"]')
    await vi.waitFor(() => expect(parts[0]!.element.hidden).toBe(true))
    expect(parts[1]!.element.hidden).toBe(false)
    expect(onDismissedChange).toHaveBeenCalledTimes(1)
  })

  it('sends a dismissal kept in a cookie to another banner, once', async () => {
    const first = await render('cookie')
    const second = await render('cookie')
    first.parts[0]!.close.click()
    await vi.waitFor(() => expect(second.parts[0]!.element.hidden).toBe(true))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(first.onDismissedChange).toHaveBeenCalledTimes(1)
    expect(second.onDismissedChange).toHaveBeenCalledTimes(1)
  })
})
