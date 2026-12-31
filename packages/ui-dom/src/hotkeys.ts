import {
  getHotkeyChordKeys,
  getHotkeyKeys as getHotkeyKeysFor,
  getInvalidHotkeyWarning,
  matchesHotkey as matchesHotkeyFor,
  matchesHotkeyChord,
  parseHotkey,
  resolveHotkeyChord,
} from '@hamur/ui-core/hotkeys'
import type {
  HotkeyCallback,
  HotkeyChord,
  HotkeyPlatformOptions,
  RegisterHotkeyOptions,
} from '@hamur/ui-core'
import { addEventListener } from '@hamur/ui-utils/addEventListener'
import { createLogOnce } from '@hamur/ui-utils/createLogOnce'
import { isElementDisabled } from '@hamur/ui-utils/isElementDisabled'
import { platform } from '@hamur/ui-utils/platform'
import { closest, contains } from '@hamur/ui-utils/shadowDom'
import { EDITABLE_SELECTOR } from './editable-target'

// Core's warning text carries the `Base UI:` prefix already.
const warnOnce = createLogOnce('warn')

const HIDDEN_SELECTOR = '[hidden], [inert], [aria-hidden="true"], dialog:not([open])'

const PRESSABLE_INPUT_TYPES = [
  'button',
  'submit',
  'reset',
  'checkbox',
  'radio',
  'color',
  'file',
  'image',
]
const NOT_TEXT_INPUT_TYPES = new Set([...PRESSABLE_INPUT_TYPES, 'range'])

const roleSelector = (role: string) => `[role="${role}"]`

const PRESSABLE_SELECTOR = [
  'button',
  'a[href]',
  'summary',
  ...PRESSABLE_INPUT_TYPES.map((type) => `input[type="${type}"]`),
  ...[
    'button',
    'link',
    'checkbox',
    'switch',
    'radio',
    'tab',
    'option',
    'menuitem',
    'menuitemcheckbox',
    'menuitemradio',
    'treeitem',
  ].map(roleSelector),
].join(',')

const TYPEAHEAD_ROLES = ['listbox', 'menu', 'menubar', 'tree', 'treegrid', 'grid']

const TYPEAHEAD_SELECTOR = TYPEAHEAD_ROLES.map(roleSelector).join(',')

const NAVIGATION_SELECTOR = [
  'input[type="range"]',
  'input[type="radio"]',
  ...['slider', 'spinbutton', ...TYPEAHEAD_ROLES, 'tablist', 'radiogroup', 'toolbar'].map(
    roleSelector,
  ),
].join(',')

const NAVIGATION_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
])

const FUNCTION_KEY = /^F(?:[1-9]|1\d|2[0-4])$/

interface Registration extends RegisterHotkeyOptions {
  chords: HotkeyChord[]
  callback: HotkeyCallback
  target: Element | Document
}

interface WindowRegistry {
  registrations: Set<Registration>
  removeListener: () => void
}

const registries = new WeakMap<Window, WindowRegistry>()
interface Control {
  registrations: Set<Registration>
  written?: string | undefined
}
const controls = new WeakMap<Element, Control>()

const noop = () => {}

function isDocument(node: Element | Document): node is Document {
  return node.nodeType === 9
}

function isElement(node: unknown): node is Element {
  return (node as Node | null)?.nodeType === 1
}

/** Whether a `keydown` matches `hotkey`, `apple` defaulting to the detected platform. */
export function matchesHotkey(
  event: KeyboardEvent,
  hotkey: string,
  options?: HotkeyPlatformOptions,
): boolean {
  return matchesHotkeyFor(event, hotkey, { apple: options?.apple ?? platform.os.apple })
}

/** The tokens of each alternative in display order, `Mod` resolved for the detected platform. */
export function getHotkeyKeys(hotkey: string, options?: HotkeyPlatformOptions): string[][] {
  return getHotkeyKeysFor(hotkey, { apple: options?.apple ?? platform.os.apple })
}

function getTextEntry(element: Element) {
  const field = closest(element, EDITABLE_SELECTOR)
  if (!field) {
    return (element as HTMLElement).isContentEditable === true ? element : null
  }
  if (field.localName === 'input') {
    return NOT_TEXT_INPUT_TYPES.has((field as HTMLInputElement).type.toLowerCase()) ? null : field
  }
  return field
}

/**
 * The element that owns the key of `chord` with focus on `element` (decision 85 rows 21 to 23): a
 * text field, a pressable for Space and Enter, a composite for its navigation and typeahead keys.
 */
export function getHotkeyKeyOwner(
  element: Element,
  chord: HotkeyChord,
  apple: boolean,
  editable?: boolean,
): Element | null {
  const modifiers = resolveHotkeyChord(chord, apple)
  const textEntry = getTextEntry(element)
  if (textEntry) {
    if (editable !== undefined) {
      return editable ? null : textEntry
    }
    const passes =
      modifiers.control ||
      modifiers.meta ||
      (chord.kind === 'named' && FUNCTION_KEY.test(chord.token))
    return passes ? null : textEntry
  }
  if (modifiers.control || modifiers.alt || modifiers.meta) {
    return null
  }
  if (chord.kind !== 'named') {
    return closest(element, TYPEAHEAD_SELECTOR)
  }
  if (chord.token === 'Space' && element.getAttribute('role') === 'listbox') {
    return element
  }
  if (chord.token === 'Space' || chord.token === 'Enter') {
    if (element.matches(':is([role="menu"],[role="menubar"])[aria-activedescendant]'))
      return element
    return closest(element, PRESSABLE_SELECTOR)
  }
  return NAVIGATION_KEYS.has(chord.token) ? closest(element, NAVIGATION_SELECTOR) : null
}

function isOutsideNativeModal(control: Element, focused: Element | null) {
  try {
    // All stacked dialogs match :modal. Only the top one contains the keyboard focus.
    const selector = 'dialog:modal'
    const modal = closest(focused, selector) ?? control.ownerDocument.querySelector(selector)
    return modal != null && closest(control, selector) !== modal
  } catch {
    // An engine without `:modal` has no native modal dialog to look for.
    return false
  }
}

function isControlAvailable(control: Element | undefined, focused: Element | null) {
  if (!control) {
    return true
  }
  return (
    control.isConnected &&
    !isElementDisabled(control as HTMLElement) &&
    closest(control, HIDDEN_SELECTOR) == null &&
    !isOutsideNativeModal(control, focused)
  )
}

function isRegistrationMatch(
  registration: Registration,
  event: KeyboardEvent,
  focused: Element | null,
  apple: boolean,
) {
  return registration.chords.some((chord) => {
    if (!matchesHotkeyChord(event, chord, apple)) {
      return false
    }
    const owner = focused && getHotkeyKeyOwner(focused, chord, apple, registration.editable)
    const { target } = registration
    return !owner || (!isDocument(target) && contains(owner, target))
  })
}

function handleKeyDown(registrations: Set<Registration>, event: KeyboardEvent) {
  if (event.defaultPrevented) {
    return
  }
  const path = event.composedPath()
  const focused = isElement(path[0]) ? path[0] : null
  const apple = platform.os.apple

  let chosen: Registration | undefined
  let chosenIndex = Infinity
  for (const registration of registrations) {
    const index = path.indexOf(registration.target)
    if (
      index === -1 ||
      index > chosenIndex ||
      !isRegistrationMatch(registration, event, focused, apple) ||
      !isControlAvailable(registration.control, focused)
    ) {
      continue
    }
    chosen = registration
    chosenIndex = index
  }

  if (!chosen) {
    return
  }
  if (chosen.preventDefault !== false) {
    event.preventDefault()
  }
  if (event.repeat && !chosen.repeat) {
    return
  }
  chosen.callback(event)
}

function syncShortcuts(control: Element, entry: Control) {
  const attribute = 'aria-keyshortcuts'
  const current = control.getAttribute(attribute)
  if (current !== null && current !== entry.written) {
    entry.written = undefined
    return
  }
  const apple = platform.os.apple
  const shortcuts = new Set<string>()
  for (const registration of entry.registrations) {
    for (const chord of registration.chords) {
      shortcuts.add(getHotkeyChordKeys(chord, apple).join('+'))
    }
  }
  if (!shortcuts.size) {
    control.removeAttribute(attribute)
    entry.written = undefined
    return
  }
  const value = [...shortcuts].join(' ')
  control.setAttribute(attribute, value)
  entry.written = value
}

function getTargetWindow(target: Element | Document) {
  return isDocument(target) ? target.defaultView : target.ownerDocument.defaultView
}

/** Runs `callback` when `hotkey` is pressed; returns the function that removes it. */
export function registerHotkey(
  hotkey: string,
  callback: HotkeyCallback,
  options: RegisterHotkeyOptions = {},
): () => void {
  if (typeof window === 'undefined') {
    return noop
  }
  const chords = parseHotkey(hotkey)
  if (!chords) {
    if (process.env.NODE_ENV !== 'production') {
      warnOnce(getInvalidHotkeyWarning(hotkey))
    }
    return noop
  }
  const target = options.target ?? document
  const win = getTargetWindow(target)
  if (!win) {
    return noop
  }

  const registration: Registration = { ...options, chords, callback, target }

  let registry = registries.get(win)
  if (!registry) {
    const registrations = new Set<Registration>()
    const removeListener = addEventListener(win, 'keydown', (event: KeyboardEvent) =>
      handleKeyDown(registrations, event),
    )
    registry = { registrations, removeListener }
    registries.set(win, registry)
  }
  registry.registrations.add(registration)

  const { control } = registration
  const entry = control && (controls.get(control) ?? { registrations: new Set<Registration>() })
  if (control && entry) {
    entry.registrations.add(registration)
    controls.set(control, entry)
    syncShortcuts(control, entry)
  }

  const owner = registry
  return () => {
    if (!owner.registrations.delete(registration)) return
    if (!owner.registrations.size) {
      owner.removeListener()
      registries.delete(win)
    }
    if (control && entry) {
      entry.registrations.delete(registration)
      if (!entry.registrations.size) controls.delete(control)
      syncShortcuts(control, entry)
    }
  }
}
