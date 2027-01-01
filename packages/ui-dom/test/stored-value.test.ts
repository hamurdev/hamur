// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStoredValue } from '../src/stored-value'
import type { StoredValueOptions } from '../src/stored-value'
import { Channel } from './stored-value-fixture'

const KEY = 'stored-value'
const parse = (raw: unknown) => (typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : null)
const create = (options: Partial<StoredValueOptions> = {}) =>
  createStoredValue(window, { storageKey: KEY, storage: 'local', ...options }, parse)
const stops: (() => void)[] = []
const watch = (options?: Partial<StoredValueOptions>) => {
  const onReceive = vi.fn()
  const stored = create(options)
  const stop = stored.watch(onReceive)
  stops.push(stop)
  return { stored, onReceive, stop }
}
const fromOtherTab = (key: string | null, newValue: string | null, storageArea = localStorage) =>
  window.dispatchEvent(new StorageEvent('storage', { key, newValue, storageArea }))
const restore = (persisted = true) =>
  window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted }))

beforeEach(() => {
  localStorage.clear()
  Channel.open = []
  Channel.sent = []
  vi.stubGlobal('BroadcastChannel', Channel)
})

afterEach(() => {
  for (const stop of stops.splice(0)) stop()
  document.cookie = `${KEY}=; path=/; max-age=0`
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe.each([{ storage: 'local' as const }, { storage: 'cookie' as const }])(
  'a value in $storage',
  ({ storage }) => {
    it('is written and read back', () => {
      const { stored, onReceive } = watch({ storage })
      expect(create({ storage }).read()).toBeNull()
      expect(stored.write('4')).toBe(true)
      expect(create({ storage }).read()).toBe(4)
      expect(onReceive).not.toHaveBeenCalled()
    })

    it('is read again when the page comes back from the cache', () => {
      const { stored, onReceive } = watch({ storage })
      stored.write('4')
      restore(false)
      expect(onReceive).not.toHaveBeenCalled()
      restore()
      expect(onReceive).toHaveBeenCalledExactlyOnceWith(4, expect.any(Event))
    })
  },
)

it('takes what another tab wrote, removed or cleared, under its own key', () => {
  const { onReceive } = watch()
  fromOtherTab('other', '1')
  fromOtherTab(KEY, '1', sessionStorage)
  expect(onReceive).not.toHaveBeenCalled()
  fromOtherTab(KEY, '1')
  fromOtherTab(KEY, 'x')
  fromOtherTab(null, null)
  expect(onReceive.mock.calls.map(([value]) => value)).toEqual([1, null, null])
})

it('sends a cookie value to the other tabs and drops a malformed one', () => {
  const first = watch({ storage: 'cookie' })
  const second = watch({ storage: 'cookie' })
  first.stored.write('7')
  expect(second.onReceive).toHaveBeenCalledExactlyOnceWith(7, expect.anything())
  expect(first.onReceive).not.toHaveBeenCalled()
  new Channel(KEY).postMessage('x')
  expect(second.onReceive).toHaveBeenCalledTimes(1)
})

it('writes a cookie after its last watcher stops', () => {
  const { stored, stop, onReceive } = watch({ storage: 'cookie' })
  stop()
  expect(Channel.open).toEqual([])
  expect(stored.write('4')).toBe(true)
  expect(stored.read()).toBe(4)
  expect(onReceive).not.toHaveBeenCalled()
  expect(Channel.open).toEqual([])
})

it.each([true, false])('keeps watchers independent (first stops first: %s)', (first) => {
  const stored = create({ storage: 'cookie' })
  const a = vi.fn()
  const b = vi.fn()
  const stopA = stored.watch(a)
  const stopB = stored.watch(b)
  stops.push(stopA, stopB)
  expect(Channel.open).toHaveLength(1)
  expect(stored.write('4')).toBe(true)
  expect(a).not.toHaveBeenCalled()
  expect(b).not.toHaveBeenCalled()

  const peer = watch({ storage: 'cookie' })
  peer.stored.write('5')
  expect(a).toHaveBeenCalledExactlyOnceWith(5, expect.anything())
  expect(b).toHaveBeenCalledExactlyOnceWith(5, expect.anything())
  const stopFirst = first ? stopA : stopB
  const stopLast = first ? stopB : stopA
  stopFirst()
  stopFirst()
  peer.stored.write('7')
  expect(first ? a : b).toHaveBeenCalledTimes(1)
  expect(first ? b : a).toHaveBeenCalledTimes(2)
  expect(first ? b : a).toHaveBeenLastCalledWith(7, expect.anything())
  stopLast()
  peer.stop()
  expect(Channel.open).toEqual([])
})

it('keeps separate subscriptions for the same cookie callback', () => {
  const { stored, onReceive, stop } = watch({ storage: 'cookie' })
  const stopAgain = stored.watch(onReceive)
  stops.push(stopAgain)
  const peer = watch({ storage: 'cookie' })
  peer.stored.write('4')
  expect(onReceive).toHaveBeenCalledTimes(2)
  stop()
  peer.stored.write('7')
  expect(onReceive).toHaveBeenCalledTimes(3)
  expect(onReceive).toHaveBeenLastCalledWith(7, expect.anything())
  stopAgain()
  peer.stop()
  expect(Channel.open).toEqual([])
})

it('broadcasts a cookie write without keeping a channel open for the writer', () => {
  const peer = watch({ storage: 'cookie' })
  const writer = create({ storage: 'cookie' })
  expect(writer.write('7')).toBe(true)
  expect(peer.onReceive).toHaveBeenCalledExactlyOnceWith(7, expect.anything())
  expect(Channel.open).toHaveLength(1)
  peer.stop()
  expect(Channel.open).toEqual([])
})

it('does not send a rejected cookie write to another tab', () => {
  const first = watch({ storage: 'cookie' })
  const second = watch({ storage: 'cookie' })
  vi.spyOn(document, 'cookie', 'set').mockImplementation(() => {})
  expect(first.stored.write('7')).toBe(false)
  expect(second.onReceive).not.toHaveBeenCalled()
})

it('survives storage that throws, and then does not read it back', () => {
  localStorage.setItem(KEY, '1')
  const { stored, onReceive } = watch()
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('full')
  })
  expect(stored.write('2')).toBe(false)
  restore()
  expect(onReceive).not.toHaveBeenCalled()
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('blocked')
  })
  expect(create().read()).toBeNull()
})

it('keeps nothing without a key', () => {
  const write = vi.spyOn(Storage.prototype, 'setItem')
  const { stored, onReceive } = watch({ storageKey: null })
  expect(stored.write('1')).toBe(false)
  fromOtherTab(null, null)
  restore()
  expect(write).not.toHaveBeenCalled()
  expect(onReceive).not.toHaveBeenCalled()
  expect(create({ storageKey: null }).read()).toBeNull()
})

it('hears nothing once stopped', () => {
  const { stop, onReceive } = watch()
  const cookie = watch({ storage: 'cookie' })
  stop()
  cookie.stop()
  fromOtherTab(KEY, '1')
  restore()
  expect(onReceive).not.toHaveBeenCalled()
  expect(Channel.open).toEqual([])
})

it('uses the cookie channel of the window that owns the stored value', () => {
  const frame = document.createElement('iframe')
  document.body.append(frame)
  try {
    const owner = frame.contentWindow!
    class FrameChannel extends Channel {}
    Object.defineProperty(owner, 'BroadcastChannel', { value: FrameChannel })
    const stored = createStoredValue(owner, { storageKey: KEY, storage: 'cookie' }, parse)
    const stop = stored.watch(vi.fn())
    stops.push(stop)
    expect(Channel.open[0]).toBeInstanceOf(FrameChannel)
    stop()
    expect(Channel.open).toHaveLength(0)
  } finally {
    frame.remove()
  }
})

it('still persists and restores cookie values when channel creation is blocked', () => {
  vi.stubGlobal(
    'BroadcastChannel',
    vi.fn(function () {
      throw new DOMException('Blocked', 'SecurityError')
    }),
  )
  const { stored, onReceive } = watch({ storage: 'cookie' })
  expect(stored.write('8')).toBe(true)
  expect(stored.read()).toBe(8)
  restore()
  expect(onReceive).toHaveBeenCalledExactlyOnceWith(8, expect.any(Event))
})

it('closes the temporary sender and reports persistence even if broadcasting fails', () => {
  const send = vi.spyOn(Channel.prototype, 'postMessage').mockImplementation(() => {
    throw new DOMException('Closed', 'InvalidStateError')
  })
  const writer = create({ storage: 'cookie' })
  expect(writer.write('2')).toBe(true)
  expect(writer.read()).toBe(2)
  expect(send).toHaveBeenCalledOnce()
  expect(Channel.open).toHaveLength(0)
})

it('uses a fresh channel after stopping and ignores a removed listener during delivery', () => {
  const { stored, stop } = watch({ storage: 'cookie' })
  stop()
  const peer = watch({ storage: 'cookie' })
  const removed = vi.fn()
  const active = vi.fn()
  const first = stored.watch(() => second())
  const second = stored.watch(removed)
  const third = stored.watch(active)
  stops.push(first, second, third)
  peer.stored.write('6')
  expect(removed).not.toHaveBeenCalled()
  expect(active).toHaveBeenCalledExactlyOnceWith(6, expect.anything())
})

it('delivers to the other cookie watchers when one throws', () => {
  const stored = create({ storage: 'cookie' })
  const error = new Error('subscriber')
  const seen: unknown[] = []
  const capture = (event: ErrorEvent) => {
    if (event.error === error) {
      seen.push(event.error)
      event.preventDefault()
    }
  }
  window.addEventListener('error', capture)
  const active = vi.fn()
  stops.push(
    stored.watch(() => {
      throw error
    }),
    stored.watch(active),
  )
  try {
    create({ storage: 'cookie' }).write('9')
    expect(seen).toEqual([error])
    expect(active).toHaveBeenCalledExactlyOnceWith(9, expect.anything())
  } finally {
    window.removeEventListener('error', capture)
  }
})
