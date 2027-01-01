import { createCookie, readCookie } from '@hamur/ui-core/cookie'
import { addEventListener } from '@hamur/ui-utils/addEventListener'

export interface StoredValueOptions {
  /** `null` keeps nothing. */
  storageKey: string | null
  storage: 'local' | 'cookie'
}

export interface StoredValue<T, Result = void> {
  /** The value kept in this browser, `null` for none. */
  read(): T | null
  /** Sends the text to other tabs and reports whether storage kept it. */
  write(raw: string): Result
  /**
   * `onReceive` gets what another tab wrote, `null` for one it removed, and what storage holds when
   * the page comes back from the back/forward cache, unless this tab could not keep its own value.
   */
  watch(onReceive: (value: T | null, event: Event) => void): () => void
}

/** A value kept in `localStorage` or a cookie, in step with the other tabs. */
export function createStoredValue<T>(
  win: Window,
  { storageKey, storage }: StoredValueOptions,
  /** A stored text, or what another tab sent, read back; `null` when it is absent or malformed. */
  parse: (raw: unknown) => T | null,
): StoredValue<T, boolean> {
  const isCookie = storage === 'cookie'
  let kept = true
  let channel: BroadcastChannel | undefined
  let watching = 0

  const openChannel = (key: string) => {
    try {
      return new (win as Window & typeof globalThis).BroadcastChannel(key)
    } catch {
      // The window can deny messaging independently of cookie access.
    }
    return undefined
  }

  const readRaw = () => {
    try {
      if (storageKey === null) return null
      return isCookie
        ? readCookie(win.document.cookie, storageKey)
        : win.localStorage.getItem(storageKey)
    } catch {
      return null
    }
  }

  return {
    read: () => parse(readRaw()),
    write(raw) {
      if (storageKey === null) return false
      try {
        if (isCookie) win.document.cookie = createCookie(storageKey, raw)
        else win.localStorage.setItem(storageKey, raw)
      } catch {
        // Storage can be full or blocked; `kept` says so.
      }
      kept = readRaw() === raw
      if (kept && isCookie) {
        const sender = channel ?? openChannel(storageKey)
        try {
          sender?.postMessage(raw)
        } catch {
          // A failure to notify peers does not undo the cookie write.
        }
        if (sender !== channel) sender?.close()
      }
      return kept
    },
    watch(onReceive) {
      if (storageKey === null) return () => {}
      const stopRestore = addEventListener(win, 'pageshow', (event) => {
        if (event.persisted && kept) onReceive(parse(readRaw()), event)
      })
      let stopSync: (() => void) | undefined
      if (isCookie) {
        channel ??= openChannel(storageKey)
        if (channel) {
          watching++
          // Native listeners isolate subscribers and handle removal during dispatch.
          stopSync = addEventListener(channel, 'message', (event) => {
            const value = parse((event as MessageEvent).data)
            if (value === null) return
            kept = true
            onReceive(value, event)
          })
        }
      } else {
        stopSync = addEventListener(win, 'storage', (event) => {
          if (event.key !== storageKey && event.key !== null) return
          if (event.storageArea !== win.localStorage) return
          kept = true
          onReceive(parse(event.newValue), event)
        })
      }
      return () => {
        stopRestore()
        if (!stopSync) return
        stopSync()
        stopSync = undefined
        if (channel && --watching === 0) {
          channel.close()
          channel = undefined
        }
      }
    },
  }
}
