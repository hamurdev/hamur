import {
  COLOR_MODE_QUERY,
  getColorModeSettings,
  parseColorModePreference,
  resolveColorMode,
} from '@hamur/ui-core/color-mode'
import { REASONS, createGenericEventDetails } from '@hamur/ui-core/events'
import { Store } from '@hamur/ui-core/store'
import type {
  ColorModeChangeEventDetails,
  ColorModeChangeReason,
  ColorModeOptions,
  ColorModePreference,
  ColorModeSettings,
  ColorModeState,
  ColorModeValue,
} from '@hamur/ui-core'
import { addEventListener } from '@hamur/ui-utils/addEventListener'
import { createStoredValue } from './stored-value'

export interface ColorMode {
  /** The options the store was made with, for `getColorModePrehydrationScript`. */
  readonly options: ColorModeOptions
  getSnapshot: () => ColorModeState
  /** The server's and the first client render's state, for the choice the server read, if any. */
  getServerSnapshot: (serverPreference?: ColorModePreference | null) => ColorModeState
  subscribe: (listener: (state: ColorModeState) => void) => () => void
  /** Keeps the choice and shows it. Does nothing on the server or while `forcedMode` is set. */
  setPreference: (preference: ColorModePreference) => void
  /** Removes the listeners. `<html>` stays as it is. */
  destroy: () => void
}

function setAttribute(element: Element, name: string, value: string) {
  if (element.getAttribute(name) !== value) element.setAttribute(name, value)
}

function writeRoot(settings: ColorModeSettings, state: ColorModeState) {
  const doc = document
  const mode = state.mode as ColorModeValue
  const root = doc.documentElement
  setAttribute(root, 'data-color-mode', mode)
  setAttribute(root, 'data-color-mode-preference', state.preference)
  for (const name of settings.darkClasses) root.classList.toggle(name, mode === 'dark')
  if (root.style.colorScheme !== mode) root.style.colorScheme = mode
  if (!settings.themeColor) return
  const metas = [...doc.querySelectorAll('meta[name="theme-color"]')]
  if (metas.length === 0) {
    const meta = doc.createElement('meta')
    meta.name = 'theme-color'
    doc.head.append(meta)
    metas.push(meta)
  }
  for (const meta of metas) setAttribute(meta, 'content', settings.themeColor[mode])
}

/** The document's color mode: the reader's choice, kept, and in step with the system and other tabs. */
export function createColorMode(options: ColorModeOptions = {}): ColorMode {
  const settings = getColorModeSettings(options)
  const serverSnapshots: Partial<Record<ColorModePreference, ColorModeState>> = {}
  const getServerSnapshot = (serverPreference?: ColorModePreference | null) => {
    const preference = parseColorModePreference(serverPreference) ?? settings.defaultPreference
    return (serverSnapshots[preference] ??= resolveColorMode(settings, preference, undefined))
  }

  if (typeof document === 'undefined') {
    return {
      options,
      getSnapshot: () => getServerSnapshot(),
      getServerSnapshot,
      subscribe: () => () => {},
      setPreference: () => {},
      destroy: () => {},
    }
  }

  const stored = createStoredValue(window, settings, parseColorModePreference)
  const system = window.matchMedia?.(COLOR_MODE_QUERY)
  const resolve = (preference: ColorModePreference | null) =>
    resolveColorMode(settings, preference, system?.matches ? 'dark' : 'light')
  const store = new Store(resolve(stored.read()))
  writeRoot(settings, store.state)

  let active = true

  const show = (
    preference: ColorModePreference | null,
    reason: ColorModeChangeReason,
    event?: Event,
  ) => {
    const next = resolve(preference)
    writeRoot(settings, next)
    // The preference and system mode determine the mode for this store's fixed settings.
    if (next.preference === store.state.preference && next.systemMode === store.state.systemMode) {
      return
    }
    store.setState(next)
    if (store.state !== next) return
    options.onColorModeChange?.(
      next,
      createGenericEventDetails(reason, event) as ColorModeChangeEventDetails,
    )
  }

  const stopSystem =
    system &&
    addEventListener(system, 'change', (event) =>
      show(store.state.preference, REASONS.media, event),
    )
  const stopStored = stored.watch((preference, event) => show(preference, REASONS.storage, event))

  return {
    options,
    getSnapshot: () => store.state,
    getServerSnapshot,
    subscribe: store.subscribe,
    setPreference(value) {
      const preference = parseColorModePreference(value)
      if (!active || !preference || settings.forcedMode) return
      stored.write(preference)
      show(preference, REASONS.none)
    },
    destroy() {
      active = false
      stopSystem?.()
      stopStored()
    },
  }
}
