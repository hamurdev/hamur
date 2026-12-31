// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getSearchFieldClearProps, isSearchFieldClearVisible } from '@hamur/ui-core'
import type { SearchFieldChangeEventDetails } from '@hamur/ui-core'
import { reset as resetWarnings } from '@hamur/ui-utils/warn'
import { createInstance } from '@hamur/ui-core/primitive/index'
import { createTestHost } from '../../ui-core/test/primitive/host'
import { searchFieldPrimitive, SearchFieldController } from '../src/search-field'

/**
 * The DOM glue of Search Field without a framework. A small adapter holds the value and the
 * composing value, writes the shown value to the Input as a controlled input does, and routes the
 * Input's `input` and `keydown` and the Clear's click to the controller as the adapters do.
 */

const os = vi.hoisted(() => ({ android: false }))
vi.mock('@hamur/ui-utils/platform', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@hamur/ui-utils/platform')>()
  return {
    platform: {
      ...actual.platform,
      os: new Proxy(actual.platform.os, {
        get: (target, name) =>
          name === 'android' ? os.android : target[name as keyof typeof target],
      }),
    },
  }
})

const controllers: SearchFieldController[] = []

afterEach(() => {
  controllers.splice(0).forEach((controller) => controller.dispose())
  document.body.innerHTML = ''
  os.android = false
  resetWarnings()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

interface Options {
  value?: string
  defaultValue?: string
  controlled?: boolean
  cancel?: boolean | ((details: SearchFieldChangeEventDetails) => boolean)
  allowPropagation?: boolean
  disabled?: boolean
  readOnly?: boolean
  onSearch?: boolean
  html?: string
  /** Writes the shown value as soon as the composing value changes, as Vue does. */
  syncRender?: boolean
}

function setup(options: Options = {}) {
  document.body.innerHTML =
    options.html ??
    '<form id="f"><div id="root"><input id="q"><button id="c" type="button">x</button></div></form>' +
      '<button id="outside">Outside</button>'
  const input = document.getElementById('q') as HTMLInputElement
  const clear = document.getElementById('c') as HTMLButtonElement
  const root = document.getElementById('root') as HTMLElement
  const state = {
    value: options.value ?? options.defaultValue ?? '',
    composingValue: null as string | null,
  }
  const onValueChange = vi.fn((_value: string, details: SearchFieldChangeEventDetails) => {
    const cancel =
      typeof options.cancel === 'function' ? options.cancel(details) : options.cancel === true
    if (cancel) {
      details.cancel()
    }
    if (options.allowPropagation) {
      details.allowPropagation()
    }
  })
  const onSearch = vi.fn()

  const controller = new SearchFieldController(() => ({
    value: state.value,
    defaultValue: options.defaultValue ?? '',
    disabled: options.disabled ?? false,
    readOnly: options.readOnly ?? false,
    onSearch: options.onSearch ? onSearch : undefined,
    change(value, details) {
      onValueChange(value, details)
      if (!details.isCanceled && !options.controlled) {
        state.value = value
        render()
      }
    },
    setComposingValue(value) {
      state.composingValue = value
      if (options.syncRender) {
        render()
      }
    },
  }))
  controllers.push(controller)

  function render() {
    const shown = state.composingValue ?? state.value
    if (input.value !== shown) {
      input.value = shown
    }
  }

  input.addEventListener('input', (event) => {
    controller.handleInputChange(input.value, event)
    render()
  })
  input.addEventListener('keydown', (event) => controller.handleKeyDown(event))
  clear.addEventListener('click', (event) => {
    getSearchFieldClearProps({
      label: 'Clear search',
      controlsId: input.id,
      disabled: options.disabled ?? false,
      readOnly: options.readOnly ?? false,
      visible: isSearchFieldClearVisible({
        value: state.value,
        composingValue: state.composingValue,
        readOnly: options.readOnly ?? false,
      }),
      hideUntilHydrated: false,
      onClear: (clickEvent) => controller.handleClearClick(clickEvent),
    }).onClick(event)
  })

  input.value = state.value
  input.defaultValue = state.value
  controller.setInputElement(input)
  controller.setClearElement(clear)
  controller.connect()

  return { controller, input, clear, root, state, onValueChange, onSearch }
}

function type(input: HTMLInputElement, value: string) {
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

function key(input: HTMLInputElement, keyName: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    key: keyName,
    ...init,
  })
  input.dispatchEvent(event)
  return event
}

function press(target: Element, eventType: 'pointerdown' | 'mousedown') {
  return target.dispatchEvent(new MouseEvent(eventType, { bubbles: true, cancelable: true }))
}

function compose(input: HTMLInputElement, eventType: 'compositionstart' | 'compositionend') {
  input.dispatchEvent(new CompositionEvent(eventType, { bubbles: true }))
}

async function resetForm(form: HTMLFormElement) {
  form.reset()
  // The request comes one task after the reset, and the write-back one task after the request.
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0)
  })
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0)
  })
}

describe('SearchFieldController', () => {
  describe('typing', () => {
    it('requests each typed value with none', () => {
      const { input, state, onValueChange } = setup()
      type(input, 'sh')
      expect(onValueChange).toHaveBeenCalledTimes(1)
      expect(onValueChange.mock.calls[0][0]).toBe('sh')
      expect(onValueChange.mock.calls[0][1].reason).toBe('none')
      expect(state.value).toBe('sh')
    })

    it('keeps the value when the change is canceled', () => {
      const { input, state } = setup({ value: 'a', cancel: true })
      type(input, 'ab')
      expect(state.value).toBe('a')
      expect(input.value).toBe('a')
    })
  })

  describe('Escape', () => {
    it('clears a filled field with escape-key, prevents it and stops its propagation', () => {
      const { input, root, state, onValueChange } = setup({ value: 'shoes' })
      const ancestor = vi.fn()
      root.addEventListener('keydown', ancestor)
      const event = key(input, 'Escape')
      expect(onValueChange).toHaveBeenCalledTimes(1)
      expect(onValueChange.mock.calls[0][0]).toBe('')
      expect(onValueChange.mock.calls[0][1].reason).toBe('escape-key')
      expect(onValueChange.mock.calls[0][1].event).toBe(event)
      expect(state.value).toBe('')
      expect(event.defaultPrevented).toBe(true)
      expect(ancestor).not.toHaveBeenCalled()
    })

    it('leaves Escape on an empty field alone', () => {
      const { input, root, onValueChange } = setup()
      const ancestor = vi.fn()
      root.addEventListener('keydown', ancestor)
      const event = key(input, 'Escape')
      expect(onValueChange).not.toHaveBeenCalled()
      expect(event.defaultPrevented).toBe(false)
      expect(ancestor).toHaveBeenCalledTimes(1)
    })

    it('prevents a canceled clear and lets it propagate', () => {
      const { input, root, state } = setup({ value: 'shoes', cancel: true })
      const ancestor = vi.fn()
      root.addEventListener('keydown', ancestor)
      const event = key(input, 'Escape')
      expect(state.value).toBe('shoes')
      expect(event.defaultPrevented).toBe(true)
      expect(ancestor).toHaveBeenCalledTimes(1)
    })

    it('clears and propagates when the app calls allowPropagation()', () => {
      const { input, root, state } = setup({ value: 'shoes', allowPropagation: true })
      const ancestor = vi.fn()
      root.addEventListener('keydown', ancestor)
      const event = key(input, 'Escape')
      expect(state.value).toBe('')
      expect(event.defaultPrevented).toBe(true)
      expect(ancestor).toHaveBeenCalledTimes(1)
    })

    it.each([
      { name: 'read-only', options: { readOnly: true } },
      { name: 'disabled', options: { disabled: true } },
    ])('is not handled when $name', ({ options }) => {
      const { input, root, onValueChange } = setup({ value: 'shoes', ...options })
      const ancestor = vi.fn()
      root.addEventListener('keydown', ancestor)
      const event = key(input, 'Escape')
      expect(onValueChange).not.toHaveBeenCalled()
      expect(event.defaultPrevented).toBe(false)
      expect(ancestor).toHaveBeenCalledTimes(1)
    })
  })

  describe('Enter', () => {
    it('calls onSearch with the value and keyboard reason and prevents it', () => {
      const { input, root, onSearch } = setup({ value: 'shoes', onSearch: true })
      const ancestor = vi.fn()
      root.addEventListener('keydown', ancestor)
      const event = key(input, 'Enter')
      expect(onSearch).toHaveBeenCalledTimes(1)
      expect(onSearch.mock.calls[0][0]).toBe('shoes')
      expect(onSearch.mock.calls[0][1].reason).toBe('keyboard')
      expect(onSearch.mock.calls[0][1].event).toBe(event)
      expect(event.defaultPrevented).toBe(true)
      expect(ancestor).toHaveBeenCalledTimes(1)
    })

    it('calls onSearch with an empty value', () => {
      const { input, onSearch } = setup({ onSearch: true })
      key(input, 'Enter')
      expect(onSearch).toHaveBeenCalledWith('', expect.anything())
    })

    it('leaves Enter alone without onSearch', () => {
      const { input } = setup({ value: 'shoes' })
      expect(key(input, 'Enter').defaultPrevented).toBe(false)
    })

    it.each([
      { name: 'read-only', options: { readOnly: true } },
      { name: 'disabled', options: { disabled: true } },
    ])('does not search when $name', ({ options }) => {
      const { input, onSearch } = setup({ value: 'shoes', onSearch: true, ...options })
      const event = key(input, 'Enter')
      expect(onSearch).not.toHaveBeenCalled()
      expect(event.defaultPrevented).toBe(false)
    })
  })

  describe('composition', () => {
    it('drops the draft when the Input is detached without a replacement', async () => {
      const { controller, input, state } = setup()
      compose(input, 'compositionstart')
      type(input, 'に')
      expect(state.composingValue).toBe('に')
      controller.setInputElement(null)
      await Promise.resolve()
      expect(controller.isComposing()).toBe(false)
      expect(state.composingValue).toBeNull()
    })

    it('holds the composing value and commits it with none at compositionend', () => {
      const { input, state, onValueChange } = setup()
      compose(input, 'compositionstart')
      type(input, 'に')
      type(input, 'にほ')
      expect(onValueChange).not.toHaveBeenCalled()
      expect(state.composingValue).toBe('にほ')
      expect(state.value).toBe('')
      expect(input.value).toBe('にほ')
      compose(input, 'compositionend')
      expect(state.composingValue).toBeNull()
      expect(onValueChange).toHaveBeenCalledTimes(1)
      expect(onValueChange.mock.calls[0][0]).toBe('にほ')
      expect(onValueChange.mock.calls[0][1].reason).toBe('none')
      expect(state.value).toBe('にほ')
    })

    it('commits the composed text when the renderer writes the shown value at once', () => {
      const { input, state, onValueChange } = setup({ syncRender: true })
      compose(input, 'compositionstart')
      type(input, 'にほ')
      expect(input.value).toBe('にほ')
      compose(input, 'compositionend')
      expect(onValueChange).toHaveBeenCalledTimes(1)
      expect(onValueChange.mock.calls[0][0]).toBe('にほ')
      expect(state.value).toBe('にほ')
      expect(input.value).toBe('にほ')
    })

    it('puts the committed value back when the commit is canceled', () => {
      const { input, state } = setup({ value: 'a', cancel: true })
      compose(input, 'compositionstart')
      type(input, 'aに')
      compose(input, 'compositionend')
      expect(state.value).toBe('a')
      expect(input.value).toBe('a')
    })

    it.each([
      { name: 'Escape', keyName: 'Escape' },
      { name: 'Enter', keyName: 'Enter' },
    ])('does not handle $name while composing', ({ keyName }) => {
      const { input, onValueChange, onSearch } = setup({ value: 'shoes', onSearch: true })
      compose(input, 'compositionstart')
      const event = key(input, keyName)
      expect(event.defaultPrevented).toBe(false)
      expect(onValueChange).not.toHaveBeenCalled()
      expect(onSearch).not.toHaveBeenCalled()
    })

    it.each([
      { name: 'isComposing', init: { isComposing: true } },
      { name: 'key code 229', init: { keyCode: 229 } },
    ])('does not handle a key marked by $name', ({ init }) => {
      const { input, onValueChange, onSearch } = setup({ value: 'shoes', onSearch: true })
      expect(key(input, 'Escape', init).defaultPrevented).toBe(false)
      expect(key(input, 'Enter', init).defaultPrevented).toBe(false)
      expect(onValueChange).not.toHaveBeenCalled()
      expect(onSearch).not.toHaveBeenCalled()
    })

    it('does not handle a key right after compositionend, and does after the window', async () => {
      const { input, onSearch } = setup({ value: 'shoes', onSearch: true })
      compose(input, 'compositionstart')
      compose(input, 'compositionend')
      expect(key(input, 'Enter').defaultPrevented).toBe(false)
      expect(onSearch).not.toHaveBeenCalled()
      await new Promise((resolve) => {
        setTimeout(resolve, 0)
      })
      expect(key(input, 'Enter').defaultPrevented).toBe(true)
      expect(onSearch).toHaveBeenCalledTimes(1)
    })

    it('on Android commits every input and does not guard the keys', () => {
      os.android = true
      const { input, state, onValueChange, onSearch } = setup({ onSearch: true })
      compose(input, 'compositionstart')
      type(input, 'sh')
      expect(state.composingValue).toBeNull()
      expect(onValueChange).toHaveBeenCalledTimes(1)
      expect(state.value).toBe('sh')
      const event = key(input, 'Enter', { isComposing: true, keyCode: 229 })
      expect(event.defaultPrevented).toBe(true)
      expect(onSearch).toHaveBeenCalledTimes(1)
      compose(input, 'compositionend')
      expect(onValueChange).toHaveBeenCalledTimes(1)
    })
  })

  describe('the Clear', () => {
    it('clears with clear-press and the Clear as trigger, then focuses the Input', () => {
      const { input, clear, state, onValueChange } = setup({ value: 'shoes' })
      const focus = vi.spyOn(input, 'focus')
      clear.click()
      expect(onValueChange).toHaveBeenCalledTimes(1)
      expect(onValueChange.mock.calls[0][0]).toBe('')
      expect(onValueChange.mock.calls[0][1].reason).toBe('clear-press')
      expect(onValueChange.mock.calls[0][1].trigger).toBe(clear)
      expect(state.value).toBe('')
      expect(focus).toHaveBeenCalledWith({ preventScroll: true })
      expect(document.activeElement).toBe(input)
    })

    it.each([
      { value: '', syncRender: false },
      { value: '', syncRender: true },
      { value: 'shoes', syncRender: false },
      { value: 'shoes', syncRender: true },
    ])(
      'discards composition on Clear with value "$value" and syncRender=$syncRender',
      ({ value, syncRender }) => {
        const { controller, input, clear, state, onValueChange } = setup({ value, syncRender })
        compose(input, 'compositionstart')
        type(input, `${value}に`)
        expect(controller.isComposing()).toBe(true)
        expect(state.composingValue).toBe(`${value}に`)
        clear.click()
        expect(controller.isComposing()).toBe(false)
        expect(state.composingValue).toBeNull()
        expect(state.value).toBe('')
        expect(input.value).toBe('')
        compose(input, 'compositionend')
        expect(state.composingValue).toBeNull()
        expect(state.value).toBe('')
        expect(input.value).toBe('')
        expect(onValueChange).toHaveBeenCalledTimes(1)
        expect(onValueChange).toHaveBeenCalledWith(
          '',
          expect.objectContaining({ reason: 'clear-press', trigger: clear }),
        )
      },
    )

    it.each([false, true])(
      'preserves composition when Clear is canceled with syncRender=%s',
      (syncRender) => {
        const { controller, input, clear, state, onValueChange } = setup({
          value: 'shoes',
          syncRender,
          cancel: (details) => details.reason === 'clear-press',
        })
        compose(input, 'compositionstart')
        type(input, 'shoesに')
        clear.click()
        expect(controller.isComposing()).toBe(true)
        expect(state.composingValue).toBe('shoesに')
        expect(state.value).toBe('shoes')
        expect(input.value).toBe('shoesに')
        compose(input, 'compositionend')
        expect(state.composingValue).toBeNull()
        expect(state.value).toBe('shoesに')
        expect(input.value).toBe('shoesに')
        expect(onValueChange).toHaveBeenCalledTimes(2)
        expect(onValueChange.mock.calls[0][1].reason).toBe('clear-press')
        expect(onValueChange.mock.calls[1][1].reason).toBe('none')
      },
    )

    it('ignores a trailing IME input after Clear and accepts the next edit', () => {
      const { input, clear, state, onValueChange } = setup({ value: 'cats' })
      compose(input, 'compositionstart')
      type(input, 'catsに')
      clear.click()
      compose(input, 'compositionend')
      input.value = 'catsに'
      input.dispatchEvent(new InputEvent('input', { inputType: 'insertCompositionText' }))
      expect(state.value).toBe('')
      expect(input.value).toBe('')
      type(input, 'new')
      expect(state.value).toBe('new')
      expect(onValueChange).toHaveBeenCalledTimes(2)
    })

    it('ignores a discarded draft after synchronously rebinding the same input', () => {
      const { controller, input, clear, onValueChange } = setup({ value: 'cats' })
      compose(input, 'compositionstart')
      type(input, 'catsに')
      expect(controller.isComposing()).toBe(true)
      clear.click()
      expect(input.value).toBe('')
      controller.setInputElement(null)
      controller.setInputElement(input)
      compose(input, 'compositionend')
      input.value = 'catsに'
      input.dispatchEvent(new InputEvent('input', { inputType: 'insertCompositionText' }))
      expect(input.value).toBe('')
      expect(onValueChange).toHaveBeenCalledTimes(1)
      type(input, 'new')
      expect(onValueChange).toHaveBeenCalledTimes(2)
    })

    it('restores the controlled value when Clear ends composition', () => {
      const { controller, input, clear, state, onValueChange } = setup({
        value: 'shoes',
        controlled: true,
      })
      compose(input, 'compositionstart')
      type(input, 'shoesに')
      clear.click()
      expect(controller.isComposing()).toBe(false)
      expect(state.composingValue).toBeNull()
      expect(input.value).toBe('shoes')
      compose(input, 'compositionend')
      expect(state.value).toBe('shoes')
      expect(input.value).toBe('shoes')
      expect(onValueChange).toHaveBeenCalledTimes(1)
      expect(onValueChange).toHaveBeenCalledWith(
        '',
        expect.objectContaining({ reason: 'clear-press' }),
      )
    })

    it('keeps the value and focus when the clear is canceled', () => {
      const { input, clear, state } = setup({ value: 'shoes', cancel: true })
      clear.focus()
      clear.click()
      expect(state.value).toBe('shoes')
      expect(document.activeElement).not.toBe(input)
    })

    it.each([
      { name: 'read-only', options: { readOnly: true } },
      { name: 'disabled', options: { disabled: true } },
    ])('does nothing on click when $name', ({ options }) => {
      const { clear, onValueChange } = setup({ value: 'shoes', ...options })
      clear.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      expect(onValueChange).not.toHaveBeenCalled()
    })

    it.each([{ type: 'pointerdown' as const }, { type: 'mousedown' as const }])(
      'prevents $type while the Input is focused',
      ({ type: pressType }) => {
        const { input, clear } = setup({ value: 'shoes' })
        expect(press(clear, pressType)).toBe(true)
        input.focus()
        expect(press(clear, pressType)).toBe(false)
      },
    )

    it('stops listening after dispose()', () => {
      const { input, clear, controller } = setup({ value: 'shoes' })
      input.focus()
      controller.dispose()
      expect(press(clear, 'pointerdown')).toBe(true)
    })

    it('listens on a Clear set after connect and not on the one it replaced', () => {
      const { input, clear, controller } = setup({ value: 'shoes' })
      const next = document.createElement('button')
      clear.after(next)
      controller.setClearElement(next)
      input.focus()
      expect(press(clear, 'pointerdown')).toBe(true)
      expect(press(next, 'pointerdown')).toBe(false)
    })
  })

  describe('form reset', () => {
    it.each([
      { name: 'the initial value', value: 'all', expected: 'all', cancel: false },
      { name: 'an edited value', value: 'cats', expected: 'all', cancel: false },
      { name: 'a canceled value change', value: 'cats', expected: 'cats', cancel: true },
    ])('ends the pending composition on reset with $name', async ({ value, expected, cancel }) => {
      const { controller, input, state, onValueChange } = setup({
        value,
        defaultValue: 'all',
        cancel,
        syncRender: true,
      })
      compose(input, 'compositionstart')
      type(input, 'に')
      expect(controller.isComposing()).toBe(true)
      await resetForm(input.form!)
      expect(state.composingValue).toBeNull()
      expect(input.value).toBe(expected)
      compose(input, 'compositionend')
      expect(state.value).toBe(expected)
      expect(onValueChange).toHaveBeenCalledTimes(value === 'all' ? 0 : 1)
    })

    it('keeps composition active when the form reset is prevented', async () => {
      const { controller, input, state } = setup()
      compose(input, 'compositionstart')
      type(input, 'に')
      input.form!.addEventListener('reset', (event) => event.preventDefault())
      await resetForm(input.form!)
      expect(controller.isComposing()).toBe(true)
      compose(input, 'compositionend')
      expect(state.value).toBe('に')
    })

    it('requests the default value with form-reset', async () => {
      const { input, state, onValueChange } = setup({ defaultValue: 'all' })
      type(input, 'shoes')
      onValueChange.mockClear()
      await resetForm(input.form!)
      expect(onValueChange).toHaveBeenCalledTimes(1)
      expect(onValueChange.mock.calls[0][0]).toBe('all')
      expect(onValueChange.mock.calls[0][1].reason).toBe('form-reset')
      expect(state.value).toBe('all')
      expect(input.value).toBe('all')
    })

    it('leaves the input alone when the reset request disposes the controller', async () => {
      const { controller, input, onValueChange } = setup({ controlled: true, value: 'shoes' })
      onValueChange.mockImplementationOnce(() => {
        controller.dispose()
        input.value = 'new owner'
      })
      await resetForm(input.form!)
      expect(onValueChange).toHaveBeenCalledTimes(1)
      expect(input.value).toBe('new owner')
    })

    it('requests nothing when the value already equals the default value', async () => {
      const { input, onValueChange } = setup({ defaultValue: 'all' })
      await resetForm(input.form!)
      expect(onValueChange).not.toHaveBeenCalled()
    })

    it('ignores a prevented reset and keeps the value in the Input', async () => {
      const { input, state, onValueChange } = setup()
      type(input, 'shoes')
      onValueChange.mockClear()
      input.form!.addEventListener('reset', (event) => event.preventDefault())
      await resetForm(input.form!)
      expect(onValueChange).not.toHaveBeenCalled()
      expect(state.value).toBe('shoes')
      expect(input.value).toBe('shoes')
    })

    it('writes the value back after a canceled reset request', async () => {
      const { input, state } = setup({ cancel: (details) => details.reason === 'form-reset' })
      type(input, 'shoes')
      await resetForm(input.form!)
      expect(state.value).toBe('shoes')
      expect(input.value).toBe('shoes')
    })

    it('writes the value back in a controlled Root that keeps its value', async () => {
      const { input, onValueChange } = setup({ value: 'shoes', controlled: true })
      await resetForm(input.form!)
      expect(onValueChange).toHaveBeenCalledTimes(1)
      expect(input.value).toBe('shoes')
    })

    it('listens on the form the `form` attribute names, after update()', async () => {
      const { input, controller, onValueChange } = setup({
        html: '<form id="f2"></form><div id="root"><input id="q"><button id="c">x</button></div>',
      })
      type(input, 'shoes')
      onValueChange.mockClear()
      input.setAttribute('form', 'f2')
      controller.update()
      await resetForm(input.form!)
      expect(onValueChange).toHaveBeenCalledWith('', expect.anything())
    })
  })

  describe('development warning', () => {
    it('warns when the Clear is inside a label', () => {
      const spy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      setup({
        html: '<label>Search <input id="q"><button id="c" type="button">x</button></label><div id="root"></div>',
      })
      expect(spy).toHaveBeenCalledTimes(1)
      expect(String(spy.mock.calls[0][0])).toContain('inside a `label`')
    })

    it('does not warn when the Clear is beside the Input', () => {
      const spy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      setup()
      expect(spy).not.toHaveBeenCalled()
    })
  })
})

it('keeps the replacement Input and Clear connected after the old parts unbind', async () => {
  const instance = createInstance(searchFieldPrimitive, {
    host: createTestHost().host(),
    options: { defaultValue: 'all' },
  })
  const api = instance.api
  const stop = api.attachRoot()
  const unbind = api.attachInput(document.createElement('input'))
  const release = api.attachClear(document.createElement('button'))
  const form = document.createElement('form')
  const input = document.createElement('input')
  const clear = document.createElement('button')
  form.append(input, clear)
  document.body.append(form)
  const unbindNext = api.attachInput(input)
  const releaseNext = api.attachClear(clear)
  unbind()
  release()
  try {
    input.focus()
    expect(press(clear, 'pointerdown')).toBe(false)
    compose(input, 'compositionstart')
    expect(api.controller.isComposing()).toBe(true)
    input.value = 'に'
    compose(input, 'compositionend')
    expect(instance.state.value).toBe('に')
    await resetForm(form)
    expect(instance.state.value).toBe('all')
  } finally {
    releaseNext()
    unbindNext()
    stop()
    instance.destroy()
  }
})
