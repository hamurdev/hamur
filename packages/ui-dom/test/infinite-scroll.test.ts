// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { INFINITE_SCROLL_LOADING_STATUS_DELAY } from '@hamur/ui-core'
import { InfiniteScrollController } from '../src/infinite-scroll'
import type { InfiniteScrollControllerParams } from '../src/infinite-scroll'

/**
 * The controller against a fake geometry: the scroll box spans 0 to 300 px, the test moves the end
 * Sentinel with `place`, and a recorded `IntersectionObserver` lets the test wake its check. The
 * test plays the adapter: it calls `afterRender()` after each change it makes to the params.
 */

class RecordedObserver {
  static instances: RecordedObserver[] = []
  observed = new Set<Element>()
  disconnected = false

  constructor(
    public callback: IntersectionObserverCallback,
    public options: IntersectionObserverInit | undefined,
  ) {
    RecordedObserver.instances.push(this)
  }

  get root() {
    return this.options?.root ?? null
  }

  observe(element: Element) {
    this.observed.add(element)
  }

  unobserve(element: Element) {
    this.observed.delete(element)
  }

  disconnect() {
    this.disconnected = true
    this.observed.clear()
  }

  takeRecords() {
    return []
  }

  fire() {
    this.callback([], this as unknown as IntersectionObserver)
  }
}

function rect(top: number, bottom: number) {
  return { top, bottom, left: 0, right: 300, x: 0, y: top, width: 300, height: bottom - top }
}

function setRect(element: HTMLElement, top: number, bottom = top) {
  element.getBoundingClientRect = () => rect(top, bottom) as DOMRect
}

function frame() {
  return new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)))
}

const cleanups: (() => void)[] = []

beforeEach(() => {
  RecordedObserver.instances = []
  vi.stubGlobal('IntersectionObserver', RecordedObserver)
})

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function setup(overrides: Partial<InfiniteScrollControllerParams> = {}) {
  const loads: any[] = []
  const params: InfiniteScrollControllerParams = {
    onLoadMore: (details) => {
      loads.push(details)
    },
    sides: {
      start: { hasMore: false, loading: undefined, error: undefined },
      end: { hasMore: true, loading: false, error: false },
    },
    mode: 'auto',
    threshold: 300,
    maxAutoLoads: Infinity,
    itemCount: undefined,
    totalCount: undefined,
    orientation: 'vertical',
    disabled: false,
    labels: undefined,
    ...overrides,
  }
  const controller = new InfiniteScrollController(() => params)

  const root = document.createElement('div')
  const scroller = document.createElement('div')
  scroller.style.overflow = 'auto'
  Object.defineProperty(scroller, 'clientHeight', { configurable: true, get: () => 300 })
  setRect(scroller, 0, 300)
  const feed = document.createElement('div')
  const sentinel = document.createElement('div')
  const status = document.createElement('div')
  scroller.append(feed, sentinel)
  root.append(scroller, status)
  document.body.append(root)

  cleanups.push(() => controller.dispose())
  const articles: HTMLElement[] = []
  function addArticles(count: number) {
    for (let index = 0; index < count; index += 1) {
      const article = document.createElement('article')
      article.setAttribute('aria-label', `Post ${articles.length + 1}`)
      feed.append(article)
      articles.push(article)
      cleanups.push(controller.registerArticle(article, () => undefined))
    }
  }

  controller.setStatusElement(status)
  cleanups.push(controller.registerFeed(feed))
  cleanups.push(controller.registerSentinel('end', sentinel))
  addArticles(10)
  controller.mount(root)
  controller.afterRender()

  return {
    controller,
    params,
    loads,
    root,
    scroller,
    feed,
    sentinel,
    status,
    articles,
    addArticles,
    place: (top: number) => setRect(sentinel, top, top + 20),
    observer: () => RecordedObserver.instances.find((instance) => !instance.disconnected)!,
  }
}

describe('InfiniteScrollController', () => {
  it.each(['cancel', 'throw'])('blocks synchronous reentry and recovers after %s', (outcome) => {
    const { controller, params } = setup()
    const load = () => controller.loadMore('end', 'imperative-action')
    const nested: boolean[] = []
    const onLoadMore = vi.fn().mockImplementationOnce((details) => {
      controller.afterRender()
      nested.push(load())
      if (outcome === 'throw') throw new Error('failed')
      details.cancel()
    })
    params.onLoadMore = onLoadMore
    if (outcome === 'throw') expect(load).toThrow('failed')
    else expect(load()).toBe(false)
    expect(nested).toEqual([false])
    expect(load()).toBe(true)
    expect(onLoadMore).toHaveBeenCalledTimes(2)
  })

  it('does not resume a request reset synchronously inside onLoadMore', () => {
    const { controller, params } = setup({ mode: 'manual' })
    const aborted = vi.fn()
    params.sides.end.loading = undefined
    params.onLoadMore = ({ signal }) => {
      signal.addEventListener('abort', aborted)
      controller.reset()
      return new Promise(() => {})
    }
    const started = controller.loadMore('end', 'trigger-press')
    expect(aborted).toHaveBeenCalledTimes(1)
    expect(started).toBe(false)
    expect(controller.getSnapshot().end.pending).toBe(false)
    params.onLoadMore = vi.fn()
    expect(controller.loadMore('end', 'imperative-action')).toBe(true)
  })

  it('rearms the side and renews its automatic load allowance on remount', () => {
    const { controller, root, observer, loads, place } = setup({ maxAutoLoads: 1 })
    place(310)
    observer().fire()
    expect(loads).toHaveLength(1)
    expect(controller.isPaused('end')).toBe(true)
    controller.dispose()
    controller.mount(root)
    controller.afterRender()
    observer().fire()
    expect(loads).toHaveLength(2)
  })

  it('observes a surviving Sentinel after its replacement unmounts', () => {
    const { controller, scroller, sentinel, observer, loads, place } = setup()
    const replacement = document.createElement('div')
    scroller.append(replacement)
    const stop = controller.registerSentinel('end', replacement)
    const previous = observer()
    expect(previous.observed.has(replacement)).toBe(true)
    stop()
    replacement.remove()
    place(310)
    previous.fire()
    expect(loads).toHaveLength(0)
    expect(observer()?.observed.has(sentinel)).toBe(true)
    observer().fire()
    expect(loads).toHaveLength(1)
  })

  it.each(['before', 'after'])(
    'focuses the first final-page item when unbound %s removal',
    (order) => {
      const { controller, root, params, articles, addArticles } = setup({ mode: 'manual' })
      const trigger = document.createElement('button')
      root.append(trigger)
      const stop = controller.registerTrigger('end', trigger)
      trigger.focus()
      controller.pressTrigger('end', new Event('click'), trigger)
      params.sides.end.loading = true
      controller.afterRender()
      expect(document.activeElement).toBe(trigger)
      params.sides.end.loading = false
      params.sides.end.hasMore = false
      addArticles(3)
      if (order === 'before') stop()
      trigger.remove()
      if (order === 'after') stop()
      controller.afterRender()
      expect(document.activeElement).toBe(articles[10])
    },
  )

  it.each([
    { side: 'start', key: 'PageUp', index: 0 },
    { side: 'end', key: 'PageDown', index: 9 },
  ] as const)('leaves $key to the browser at a disabled edge', ({ side, key, index }) => {
    const { controller, root, params, articles } = setup({ disabled: true })
    params.sides.start.hasMore = true
    const trigger = document.createElement('button')
    root.append(trigger)
    cleanups.push(controller.registerTrigger(side, trigger))
    const article = articles[index]
    article.addEventListener('keydown', controller.getFeedProps().onKeyDown)
    article.focus()
    for (const disabled of [true, false]) {
      trigger.disabled = disabled
      const event = new KeyboardEvent('keydown', { key, cancelable: true })
      expect(article.dispatchEvent(event)).toBe(true)
      expect(document.activeElement).toBe(article)
    }
  })

  it('publishes the roving index on focus and removal', async () => {
    const { controller, feed, articles } = setup({ mode: 'manual' })
    const extra = document.createElement('article')
    feed.append(extra)
    const stop = controller.registerArticle(extra, () => undefined)
    const changed = vi.fn()
    cleanups.push(controller.subscribe(changed))
    feed.addEventListener('focusin', controller.getFeedProps().onFocus)
    extra.focus()
    expect(extra.tabIndex).toBe(0)
    expect(controller.getSnapshot().currentIndex).toBe(10)
    expect(changed).toHaveBeenCalledTimes(1)
    stop()
    extra.remove()
    await Promise.resolve()
    expect(articles[0].tabIndex).toBe(0)
    expect(controller.getSnapshot().currentIndex).toBeNull()
    expect(changed).toHaveBeenCalledTimes(2)
  })

  it.each(['start', 'end'] as const)(
    'announces an initial %s load and only newly loaded items',
    (side) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      const { controller, params, status, articles, feed, addArticles } = setup({
        sides: {
          start: { hasMore: true, loading: side === 'start', error: false },
          end: { hasMore: true, loading: side === 'end', error: false },
        },
      })
      vi.advanceTimersByTime(INFINITE_SCROLL_LOADING_STATUS_DELAY)
      expect(status.textContent).toBe('Loading more items')
      addArticles(2)
      if (side === 'start') feed.prepend(...articles.slice(-2))
      params.sides[side].loading = false
      controller.afterRender()
      expect(status.textContent).toBe('Items loaded: 2')
    },
  )

  describe('observers', () => {
    it('observes the Sentinel from its scroll box with the threshold as the margin', () => {
      const { observer, sentinel, scroller } = setup()

      expect(RecordedObserver.instances).toHaveLength(1)
      expect(observer().observed.has(sentinel)).toBe(true)
      expect(observer().options?.root).toBe(scroller)
      expect(observer().options?.rootMargin).toBe('300px 0px')
    })

    it('watches from the viewport when no box scrolls', () => {
      const controller = new InfiniteScrollController(() => ({
        onLoadMore: undefined,
        sides: {
          start: { hasMore: false, loading: undefined, error: undefined },
          end: { hasMore: true, loading: undefined, error: undefined },
        },
        mode: 'auto',
        threshold: 300,
        maxAutoLoads: Infinity,
        itemCount: undefined,
        totalCount: undefined,
        orientation: 'vertical',
        disabled: false,
        labels: undefined,
      }))
      const sentinel = document.createElement('div')
      document.body.append(sentinel)

      const release = controller.registerSentinel('end', sentinel)

      expect(RecordedObserver.instances[0].options?.root ?? null).toBe(null)
      release()
      controller.dispose()
    })

    it('observes a slotted Sentinel from the scroll box around the slot', () => {
      const { controller, observer, root, scroller, sentinel } = setup()
      const host = document.createElement('div')
      root.append(host)
      host.append(sentinel)
      host.attachShadow({ mode: 'open' }).append(scroller)
      scroller.append(document.createElement('slot'))
      controller.afterRender()
      expect(observer().root).toBe(scroller)
    })

    it.skipIf(typeof IntersectionObserver === 'undefined').each(['direct', 'forwarded'])(
      'loads after %s slot reassignment changes the scroll box without rendering the Root',
      async (kind) => {
        vi.unstubAllGlobals()
        const { controller, feed, loads, root, sentinel } = setup({ threshold: 0 })
        const host = document.createElement('div')
        root.append(host)
        host.append(feed, sentinel)
        const shadow = host.attachShadow({ mode: 'open' })
        const nested = document.createElement('div')
        if (kind === 'forwarded') shadow.append(nested)
        const inner = kind === 'direct' ? shadow : nested.attachShadow({ mode: 'open' })
        const a = document.createElement('slot')
        const b = document.createElement('slot')
        b.name = 'forward'
        nested.append(a, b)
        const box = (name: string) => {
          const scroller = document.createElement('div')
          scroller.style.cssText = 'height: 200px; overflow: auto'
          const slot = document.createElement('slot')
          slot.name = name
          scroller.append(slot)
          inner.append(scroller)
          return scroller
        }
        const first = box('')
        const next = box('next')
        feed.style.height = '600px'
        sentinel.style.height = '20px'
        controller.afterRender()
        await frame()
        await frame()
        expect(first.scrollHeight).toBeGreaterThan(first.clientHeight)
        expect(loads).toHaveLength(0)

        if (kind === 'forwarded') {
          feed.slot = 'forward'
          sentinel.slot = 'forward'
          await frame()
          expect(first.scrollHeight).toBeGreaterThan(first.clientHeight)
          b.slot = 'next'
        } else {
          feed.slot = 'next'
          sentinel.slot = 'next'
        }
        await frame()
        await frame()
        expect(next.scrollHeight).toBeGreaterThan(next.clientHeight)
        expect(loads).toHaveLength(0)
        next.scrollTop = next.scrollHeight
        await vi.waitFor(() => expect(loads).toHaveLength(1))
        expect(loads[0].reason).toBe('scroll')
      },
    )

    it('rebinds the same Sentinel only when its scroll box changes', () => {
      const { controller, observer, root, scroller, sentinel } = setup()
      const initial = observer()
      expect(initial.root).toBe(scroller)

      const next = document.createElement('div')
      next.style.overflow = 'auto'
      Object.defineProperty(next, 'clientHeight', { value: 300 })
      root.append(next)
      next.append(sentinel)
      controller.afterRender()

      expect(initial.disconnected).toBe(true)
      const current = observer()
      expect(current.root).toBe(next)
      expect(current.observed.has(sentinel)).toBe(true)

      controller.afterRender()
      expect(observer()).toBe(current)
    })

    it.skipIf(typeof IntersectionObserver === 'undefined')(
      'loads when the retained Sentinel enters the new scroll box',
      async () => {
        vi.unstubAllGlobals()
        const { controller, feed, loads, root, sentinel } = setup({ threshold: 0 })
        const next = document.createElement('div')
        next.style.cssText = 'height: 200px; overflow: auto'
        feed.style.height = '600px'
        sentinel.style.height = '20px'
        root.append(next)
        next.append(feed, sentinel)
        controller.afterRender()
        await frame()
        await frame()
        expect(loads).toHaveLength(0)

        next.scrollTop = next.scrollHeight
        await vi.waitFor(() => expect(loads).toHaveLength(1))
        expect(loads[0].reason).toBe('scroll')
      },
    )

    it('ignores a queued callback from the previous scroll box', () => {
      const { controller, observer, root, sentinel, loads, place } = setup()
      const initial = observer()
      root.append(sentinel)
      controller.afterRender()
      expect(initial.disconnected).toBe(true)
      place(100)
      initial.fire()
      expect(loads).toHaveLength(0)
      observer().fire()
      expect(loads).toHaveLength(1)
    })

    it.each([
      { when: 'during', loading: true },
      { when: 'just after', loading: false },
    ])('moves only a pending anchor when the feed moves $when a prepend', async ({ loading }) => {
      const { controller, params, root, scroller, feed, articles } = setup()
      const start = document.createElement('div')
      scroller.prepend(start)
      cleanups.push(controller.registerSentinel('start', start))
      params.sides.start.hasMore = true
      Object.defineProperty(scroller, 'offsetHeight', { value: 300 })
      setRect(articles[0], 10, 50)
      scroller.scrollBy = vi.fn()
      controller.loadMore('start', 'imperative-action')
      params.sides.start.loading = loading
      controller.afterRender()
      expect(scroller.style.getPropertyValue('overflow-anchor')).toBe('none')

      const next = document.createElement('div')
      next.style.overflow = 'auto'
      Object.defineProperty(next, 'clientHeight', { value: 300 })
      Object.defineProperty(next, 'offsetHeight', { value: 300 })
      setRect(next, 400, 700)
      next.scrollBy = vi.fn()
      root.append(next)
      next.append(start, feed)
      setRect(articles[0], 410, 450)
      controller.afterRender()
      expect(scroller.scrollBy).not.toHaveBeenCalled()
      expect(scroller.style.getPropertyValue('overflow-anchor')).toBe('')
      expect(next.style.getPropertyValue('overflow-anchor')).toBe(loading ? 'none' : '')

      setRect(articles[0], 460, 500)
      params.sides.start.loading = false
      controller.afterRender()
      expect(next.scrollBy).toHaveBeenCalledTimes(loading ? 1 : 0)
      await frame()
      expect(next.style.getPropertyValue('overflow-anchor')).toBe('')
    })

    it('creates a new observer when the threshold changes', () => {
      const { controller, params } = setup()
      expect(RecordedObserver.instances).toHaveLength(1)

      params.threshold = 100
      controller.afterRender()

      expect(RecordedObserver.instances).toHaveLength(2)
      expect(RecordedObserver.instances[0].disconnected).toBe(true)
      expect(RecordedObserver.instances[1].options?.rootMargin).toBe('100px 0px')
    })

    it('disconnects every observer on dispose()', () => {
      const { controller, observer } = setup()
      const instance = observer()
      expect(instance.disconnected).toBe(false)

      controller.dispose()

      expect(instance.disconnected).toBe(true)
    })
  })

  describe('arming and chaining', () => {
    it('loads once per arrival within the threshold', () => {
      const { loads, place, observer } = setup()
      place(700)
      observer().fire()
      expect(loads).toHaveLength(0)

      place(550)
      observer().fire()
      expect(loads.map((details) => details.reason)).toEqual(['scroll'])
    })

    it('does not load again while the user stays near after a load that added nothing', async () => {
      const { controller, params, loads, place, observer } = setup()
      place(500)
      observer().fire()
      expect(loads).toHaveLength(1)
      params.sides.end.loading = true
      controller.afterRender()

      params.sides.end.loading = false
      controller.afterRender()
      await frame()
      observer().fire()

      expect(loads).toHaveLength(1)

      place(900)
      observer().fire()
      place(500)
      observer().fire()
      expect(loads).toHaveLength(2)
    })

    it('chains a load after one that added Articles while the Sentinel is still near', async () => {
      const { controller, params, loads, place, observer, addArticles } = setup()
      place(500)
      observer().fire()
      params.sides.end.loading = true
      controller.afterRender()

      addArticles(3)
      params.sides.end.loading = false
      controller.afterRender()
      await frame()

      expect(loads.map((details) => details.reason)).toEqual(['scroll', 'scroll'])
    })

    it('pauses a side after maxAutoLoads and resumes at reset()', async () => {
      const { controller, params, loads, place, observer, addArticles } = setup({ maxAutoLoads: 1 })
      place(500)
      observer().fire()
      params.sides.end.loading = true
      controller.afterRender()
      addArticles(1)
      params.sides.end.loading = false
      controller.afterRender()
      await frame()

      expect(loads).toHaveLength(1)
      expect(controller.getSideState('end').paused).toBe(true)

      controller.reset()
      expect(controller.getSideState('end').paused).toBe(false)
      await frame()

      expect(loads.map((details) => details.reason)).toEqual(['scroll', 'scroll'])
    })

    it('never loads a disabled Root or an ended side automatically', () => {
      const { params, loads, place, observer } = setup({ disabled: true })
      place(500)
      observer().fire()
      params.disabled = false
      params.sides.end.hasMore = false
      observer().fire()

      expect(loads).toHaveLength(0)
    })
  })

  describe('the promise path', () => {
    it('derives loading and error from the promise, and aborts its signal at reset()', async () => {
      let reject!: (error: unknown) => void
      const { controller, params, loads } = setup()
      params.sides.end = { hasMore: true, loading: undefined, error: undefined }
      params.onLoadMore = (details) => {
        loads.push(details)
        return new Promise((_, fail) => {
          reject = fail
        })
      }

      controller.loadMore('end', 'trigger-press')
      expect(controller.getStatus('end')).toBe('loading')

      reject(new Error('down'))
      await Promise.resolve()
      await Promise.resolve()
      expect(controller.getStatus('end')).toBe('error')
      controller.afterRender()

      controller.loadMore('end', 'trigger-press')
      expect(controller.getStatus('end')).toBe('loading')
      const { signal } = loads[1]
      controller.reset()

      expect(signal.aborted).toBe(true)
      expect(controller.getStatus('end')).toBe('idle')
    })

    it('ignores a promise that settles after its signal aborted', async () => {
      let reject!: (error: unknown) => void
      const { controller, params } = setup()
      params.sides.end = { hasMore: true, loading: undefined, error: undefined }
      params.onLoadMore = () =>
        new Promise((_, fail) => {
          reject = fail
        })
      controller.loadMore('end', 'imperative-action')

      controller.reset()
      reject(new Error('late'))
      await Promise.resolve()
      await Promise.resolve()

      expect(controller.getStatus('end')).toBe('idle')
    })

    it('starts nothing when the app cancels the call', () => {
      const { controller, params } = setup()
      params.sides.end = { hasMore: true, loading: undefined, error: undefined }
      params.onLoadMore = (details) => {
        details.cancel()
        return new Promise(() => {})
      }

      expect(controller.loadMore('end', 'trigger-press')).toBe(false)
      expect(controller.getStatus('end')).toBe('idle')
    })

    it('drops the aborted request from the snapshot on remount', () => {
      const { controller, params, root } = setup()
      params.sides.end.loading = undefined
      params.onLoadMore = () => new Promise(() => {})
      controller.loadMore('end', 'imperative-action')
      controller.afterRender()
      expect(controller.getSnapshot().end.pending).toBe(true)
      controller.dispose()
      controller.mount(root)
      controller.afterRender()
      expect(controller.getSnapshot().end.pending).toBe(false)
    })

    it('does not announce or focus additions on remount for an aborted Trigger request', () => {
      const { controller, params, root, status, addArticles } = setup()
      const trigger = document.createElement('button')
      root.append(trigger)
      trigger.focus()
      params.sides.end.loading = undefined
      params.onLoadMore = () => new Promise(() => {})
      controller.loadMore('end', 'trigger-press', undefined, trigger)
      controller.afterRender()
      expect(controller.getStatus('end')).toBe('loading')
      controller.dispose()
      addArticles(1)
      controller.mount(root)
      controller.afterRender()
      expect(document.activeElement).toBe(trigger)
      expect(status.textContent).toBe('')
    })

    it('aborts the pending signal on dispose()', () => {
      const { controller, params, loads } = setup()
      params.sides.end = { hasMore: true, loading: undefined, error: undefined }
      params.onLoadMore = (details) => {
        loads.push(details)
        return new Promise(() => {})
      }
      controller.loadMore('end', 'trigger-press')

      controller.dispose()

      expect(loads[0].signal.aborted).toBe(true)
    })
  })

  describe('the status timer', () => {
    it('announces loading after the delay, once, and clears the timer on dispose()', () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      const { controller, params, status } = setup()
      controller.loadMore('end', 'trigger-press')
      params.sides.end.loading = true
      controller.afterRender()

      vi.advanceTimersByTime(INFINITE_SCROLL_LOADING_STATUS_DELAY - 1)
      expect(status.textContent).toBe('')
      vi.advanceTimersByTime(1)
      expect(status.textContent).toBe('Loading more items')

      params.sides.end.loading = false
      controller.afterRender()
      params.sides.end.loading = true
      controller.afterRender()
      expect(vi.getTimerCount()).toBeGreaterThan(0)

      controller.dispose()
      expect(vi.getTimerCount()).toBe(0)
    })

    it.each(['Fetching', ''])('uses the latest delayed loading label "%s"', (loading) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      const { controller, params, status } = setup()
      params.sides.end.loading = true
      controller.afterRender()
      vi.advanceTimersByTime(INFINITE_SCROLL_LOADING_STATUS_DELAY - 1)
      expect(status.textContent).toBe('')
      params.labels = { loading }
      controller.afterRender()
      vi.advanceTimersByTime(1)
      expect(status.textContent).toBe(loading)
    })

    it('announces the count of new Articles when a load ends', () => {
      const { controller, params, status, addArticles } = setup()
      controller.loadMore('end', 'trigger-press')
      params.sides.end.loading = true
      controller.afterRender()

      addArticles(4)
      params.sides.end.loading = false
      controller.afterRender()

      expect(status.textContent).toBe('Items loaded: 4')
    })
  })

  describe('articles', () => {
    it('numbers the Articles by DOM order, writes the mounted count and one Tab stop', () => {
      const { articles } = setup()

      expect(articles.map((article) => article.getAttribute('aria-posinset'))).toEqual(
        Array.from({ length: 10 }, (_, index) => String(index + 1)),
      )
      expect(articles.every((article) => article.getAttribute('aria-setsize') === '10')).toBe(true)
      expect(articles.filter((article) => article.tabIndex === 0)).toEqual([articles[0]])
    })
  })
})
