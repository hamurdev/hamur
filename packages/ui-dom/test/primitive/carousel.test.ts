// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { loadKernel } from '../../../ui-core/test/primitive/kernel'
import { mount } from './mount'

async function loadCarousel() {
  const k = await loadKernel()
  const kernel = await import('@hamur/ui-core/primitive/index')
  const module = await import('../../src/carousel')
  return { ...k, kernel, ...module }
}

describe('carouselPrimitive', () => {
  let s: Awaited<ReturnType<typeof loadCarousel>>
  const unmounts: (() => void)[] = []
  beforeAll(async () => {
    s = await loadCarousel()
  })
  afterEach(() => {
    for (const unmount of unmounts.splice(0)) unmount()
    document.body.innerHTML = ''
  })

  const create = (options: Record<string, unknown> = {}) =>
    s.kernel.createInstance(s.carouselPrimitive, { host: s.testHost.host(), options })
  const part = (...args: Parameters<typeof mount>) => {
    const mounted = mount(...args)
    unmounts.push(mounted.unmount)
    return mounted
  }
  const slides = (instance: ReturnType<typeof create>, count: number) =>
    Array.from(
      { length: count },
      (_, index) => part(instance, 'slide', { tag: 'div', props: { key: `s${index}` } }).element,
    )

  it('indexes the Slides by DOM order once bound and names each "N of M"', () => {
    const instance = create()
    const row = slides(instance, 3)

    expect(row.map((slide) => slide.getAttribute('data-index'))).toEqual(['0', '1', '2'])
    expect(row.map((slide) => slide.getAttribute('aria-label'))).toEqual([
      '1 of 3',
      '2 of 3',
      '3 of 3',
    ])
    expect(row[0].hasAttribute('data-active')).toBe(true)
    expect(row[1].hasAttribute('data-active')).toBe(false)
    expect(row[0].id).toBe('base-ui-s0')
  })

  it('disables Previous on the first page and Next on the last without loop', () => {
    const instance = create({ defaultValue: 0 })
    slides(instance, 2)
    const previous = part(instance, 'previous', { tag: 'button' }).element
    const next = part(instance, 'next', { tag: 'button' }).element

    expect(previous.getAttribute('aria-disabled')).toBe('true')
    expect(previous.hasAttribute('data-disabled')).toBe(true)
    expect(next.hasAttribute('data-disabled')).toBe(false)
    expect(previous.getAttribute('aria-label')).toBe('Previous slide')
  })

  it('renders the AutoplayControl only with autoplay, named by what pressing it does', () => {
    const off = create()
    expect(part(off, 'autoplayControl', { tag: 'button' }).element.isConnected).toBe(false)

    const on = create({ autoplay: true })
    const control = part(on, 'autoplayControl', { tag: 'button' }).element
    expect(control.isConnected).toBe(true)
    expect(control.getAttribute('aria-label')).toBe('Stop automatic slide show')
    expect(control.hasAttribute('data-playing')).toBe(true)
  })

  it('turns the Slides into tab panels while a TabList is mounted', () => {
    const instance = create()
    const [first] = slides(instance, 2)
    expect(first.getAttribute('role')).toBe('group')

    const list = part(instance, 'tabList', { tag: 'div' })
    const tab = part(instance, 'tab', { tag: 'button', props: { page: 0 } }).element
    expect(first.getAttribute('role')).toBe('tabpanel')
    expect(tab.getAttribute('aria-selected')).toBe('true')
    expect(tab.getAttribute('aria-controls')).toBe('base-ui-s0')

    list.unmount()
    expect(first.getAttribute('role')).toBe('group')
  })

  it('stops on focus after an ignored control press and an external start', () => {
    const reasons: string[] = []
    const options = {
      autoplay: true,
      playing: false,
      onPlayingChange: (_: boolean, details: { reason: string }) => reasons.push(details.reason),
    }
    const instance = create(options)
    const api = instance.api as unknown as import('../../src/carousel').CarouselApi
    const root = part(instance, 'root', { tag: 'div' }).element
    const control = part(instance, 'autoplayControl', { tag: 'button', container: () => root })
    ;(control.element as HTMLElement).click()
    api.sync()
    expect(root.hasAttribute('data-playing')).toBe(false)
    instance.update({ ...options, playing: true } as never)
    api.sync()
    expect(root.hasAttribute('data-playing')).toBe(true)
    ;(control.element as HTMLElement).focus()
    expect(reasons).toEqual(['autoplay-press', 'focus-in'])
  })

  it('waits for the bound Root to check reduced motion in its own window', () => {
    const frame = document.createElement('iframe')
    document.body.append(frame)
    Object.defineProperty(frame.contentWindow, 'matchMedia', {
      value: (query: string) => ({ matches: query === '(prefers-reduced-motion: reduce)' }),
    })
    const instance = create({ autoplay: true })
    const api = instance.api as unknown as import('../../src/carousel').CarouselApi
    api.sync()
    const control = part(instance, 'autoplayControl', { tag: 'button' }).element
    expect(control.hasAttribute('data-playing')).toBe(true)
    const root = part(instance, 'root', { container: () => frame.contentDocument!.body })
    expect(root.element.ownerDocument).toBe(frame.contentDocument)
    expect(control.hasAttribute('data-playing')).toBe(false)
  })

  it('sets actionsRef once the Root is bound and clears it on unbind', () => {
    const actionsRef = { current: null as { next(): void } | null }
    const instance = create({ actionsRef })
    slides(instance, 2)
    expect(actionsRef.current).toBe(null)

    const root = mount(instance, 'root', { tag: 'div' })
    expect(typeof actionsRef.current?.next).toBe('function')
    expect(root.element.getAttribute('aria-roledescription')).toBe('carousel')
    root.unmount()
    expect(actionsRef.current).toBe(null)
  })
})
