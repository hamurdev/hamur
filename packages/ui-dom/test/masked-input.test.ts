// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { platform } from '@hamur/ui-utils/platform'
import { reset as resetWarnings } from '@hamur/ui-utils/warn'
import { MaskedInputController } from '../src/masked-input'
import type { MaskedInputControllerParams } from '../src/masked-input'

const PHONE = '(999) 999-9999'

// The platform is a module namespace, which a browser lets nobody spy on.
const isJSDOM = /jsdom/.test(navigator.userAgent)

let warnSpy: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.useFakeTimers()
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  document.body.innerHTML = ''
  warnSpy.mockRestore()
  vi.useRealTimers()
  vi.restoreAllMocks()
  resetWarnings()
})

function card(value: string) {
  return /^3[47]/.test(value) ? '9999 999999 99999' : '9999 9999 9999 9999'
}

function baseParams(
  overrides: Partial<MaskedInputControllerParams> = {},
): MaskedInputControllerParams {
  return {
    value: '',
    defaultValue: '',
    mask: PHONE,
    tokens: undefined,
    normalizeValue: undefined,
    overwrite: false,
    formatOnBlur: false,
    formValue: 'raw',
    placeholderChar: '_',
    disabled: false,
    readOnly: false,
    controlled: false,
    hasValueChangeHandler: true,
    request: vi.fn(),
    onComplete: vi.fn(),
    onInvalid: vi.fn(),
    setFocused: vi.fn(),
    ...overrides,
  }
}

function setup(overrides: Partial<MaskedInputControllerParams> = {}) {
  const state = { value: overrides.value ?? '', ignore: false }
  const request = vi.fn((value: string, details: any) => {
    if (!details.isCanceled && !state.ignore) {
      state.value = value
    }
  })
  const callbacks = { onComplete: vi.fn(), onInvalid: vi.fn(), setFocused: vi.fn() }
  let params: MaskedInputControllerParams
  const build = () => {
    params = baseParams({ ...callbacks, ...overrides, request, value: state.value })
  }
  build()
  const controller = new MaskedInputController(() => params)
  const form = document.createElement('form')
  const input = document.createElement('input')
  input.value = controller.model().text
  const hidden = document.createElement('input')
  form.append(input, hidden)
  document.body.append(form)
  controller.registerInput(input)
  controller.registerHidden(hidden)
  controller.connect()
  const render = () => {
    build()
    hidden.value = controller.model().formValue
    controller.flush()
  }
  render()
  input.focus()
  const beforeInput = (inputType: string, data: string | null = null, cancelable = true) => {
    const event = new InputEvent('beforeinput', { inputType, data, cancelable, bubbles: true })
    const prevented = !input.dispatchEvent(event)
    render()
    return prevented
  }
  const typeText = (text: string) => {
    for (const char of Array.from(text)) {
      beforeInput('insertText', char)
    }
  }
  const nativeInput = (text: string, inputType?: string) => {
    input.value = text
    input.dispatchEvent(new InputEvent('input', { inputType, bubbles: true }))
    render()
  }
  const key = (init: KeyboardEventInit) => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
    const prevented = !input.dispatchEvent(event)
    render()
    return prevented
  }
  return {
    controller,
    input,
    hidden,
    form,
    state,
    request,
    params: () => params,
    render,
    beforeInput,
    typeText,
    nativeInput,
    key,
  }
}

describe('MaskedInputController', () => {
  it('prevents typing and writes the formatted text and caret in the same task', () => {
    const { input, request, beforeInput } = setup()
    expect(beforeInput('insertText', '5')).toBe(true)
    expect(input.value).toBe('(5')
    expect(input.selectionStart).toBe(2)
    expect(request.mock.calls[0][0]).toBe('5')
    expect(request.mock.calls[0][1]).toMatchObject({
      reason: 'input-change',
      formattedValue: '(5',
      complete: false,
    })
  })

  it('reports a rejected character before conforming and changes nothing', () => {
    const { input, request, typeText, beforeInput, params } = setup()
    typeText('555')
    request.mockClear()
    expect(beforeInput('insertText', 'a')).toBe(true)
    expect(input.value).toBe('(555')
    expect(request).not.toHaveBeenCalled()
    expect(params().onInvalid).toHaveBeenCalledWith(
      '(555a',
      expect.objectContaining({ reason: 'input-change' }),
    )
  })

  it('leaves the text and caret when the change is canceled', () => {
    const { input, request, typeText, beforeInput } = setup()
    typeText('55')
    request.mockImplementationOnce((_value, details) => details.cancel())
    beforeInput('insertText', '5')
    expect(input.value).toBe('(55')
    expect(input.selectionStart).toBe(3)
  })

  it('writes the rendered text back when the value is not kept', () => {
    const { input, state, typeText, beforeInput } = setup()
    typeText('55')
    input.setSelectionRange(2, 2)
    state.ignore = true
    beforeInput('insertText', '9')
    expect(input.value).toBe('(55')
    expect(input.selectionStart).toBe(2)
  })

  it.each(['paste', 'autofill'])('conforms formatted %s while editing raw text', (method) => {
    const { input, hidden, state, beforeInput, nativeInput, params } = setup({
      mask: '+1 (999) 999-9999',
      formatOnBlur: true,
    })
    const text = '+1 (617) 253-5702'
    if (method === 'paste') beforeInput('insertFromPaste', text)
    else nativeInput(text)
    expect(state.value).toBe('6172535702')
    expect(input.value).toBe('6172535702')
    expect(hidden.value).toBe('6172535702')
    expect(params().onInvalid).not.toHaveBeenCalled()
    expect(params().onComplete).toHaveBeenCalledTimes(1)
    input.blur()
    expect(input.value).toBe(text)
  })

  it('refits the stored value and edits with a replacement token transform', () => {
    const pattern = /[a-zA-Z]/
    const token = (transform: (char: string) => string) => ({ A: { pattern, transform } })
    const options = { mask: 'AA', tokens: token((char) => char.toUpperCase()) }
    const { controller, input, hidden, render, typeText } = setup(options)
    typeText('a')
    expect(input.value).toBe('A')
    options.tokens = token((char) => char.toLowerCase())
    render()
    expect(controller.model().value).toBe('a')
    typeText('B')
    expect(input.value).toBe('ab')
    expect(hidden.value).toBe('ab')
  })

  it('derives keyboard hints from the active mask', () => {
    const { controller, beforeInput } = setup({
      mask: (value) => (value.startsWith('1') ? '9aa' : '999'),
    })
    expect(controller.model().inputMode).toBe('numeric')
    beforeInput('insertText', '1')
    expect(controller.model().inputMode).toBe('text')
    beforeInput('deleteContentBackward')
    expect(controller.model().inputMode).toBe('numeric')
  })

  it('reports paste with its own reason and completes', () => {
    const { request, beforeInput, params } = setup()
    beforeInput('insertFromPaste', '(555) 123-4567')
    expect(request.mock.calls[0][1].reason).toBe('input-paste')
    expect(params().onInvalid).not.toHaveBeenCalled()
    expect(params().onComplete).toHaveBeenCalledWith(
      '5551234567',
      expect.objectContaining({ reason: 'input-paste', formattedValue: '(555) 123-4567' }),
    )
  })

  it('passes only raw characters to the mask when insertion moves a separator', () => {
    const mask = vi.fn((_value: string) => '99-99')
    const { input, beforeInput } = setup({ mask, value: '123' })
    expect(input.value).toBe('12-3')
    input.setSelectionRange(0, 0)
    mask.mockClear()
    beforeInput('insertText', '9')
    expect(input.value).toBe('91-23')
    expect(mask.mock.calls.map(([value]) => value)).toContain('9123')
    expect(mask.mock.calls.some(([value]) => value.includes('-'))).toBe(false)
  })

  it('omits the overwritten digit from the raw candidate', () => {
    const mask = vi.fn((_value: string) => '999')
    const { input, beforeInput } = setup({ mask, value: '123', overwrite: true })
    input.setSelectionRange(0, 0)
    mask.mockClear()
    beforeInput('insertText', '9')
    expect(input.value).toBe('923')
    const candidates = mask.mock.calls.map(([value]) => value)
    expect(candidates).toContain('923')
    expect(candidates).not.toContain('9123')
  })

  it.each([
    {
      name: 'tail of an overwrite',
      mask: (value: string) => (value.startsWith('9') ? '99' : '999'),
      value: '123',
      overwrite: true,
      caret: 0,
      data: '9',
      attempted: '9123',
    },
    {
      name: 'prefix of an insertion',
      mask: (value: string) => (value.endsWith('x') ? 'aaa' : '99*'),
      value: '12',
      overwrite: false,
      caret: 2,
      data: 'x',
      attempted: '12x',
    },
  ])(
    'refuses a mask change that loses the $name',
    ({ mask, value, overwrite, caret, data, attempted }) => {
      const { input, beforeInput, hidden, request, params } = setup({ mask, value, overwrite })
      input.setSelectionRange(caret, caret)
      beforeInput('insertText', data)
      expect(request).not.toHaveBeenCalled()
      expect(hidden.value).toBe(value)
      expect(input.value).toBe(value)
      expect(input.selectionStart).toBe(caret)
      expect(params().onInvalid).toHaveBeenCalledTimes(1)
      expect(params().onInvalid).toHaveBeenCalledWith(
        attempted,
        expect.objectContaining({ reason: 'input-change' }),
      )
    },
  )

  it('retains the original mask after a refused second pass', () => {
    const { controller, input, beforeInput, request } = setup({
      mask: (value) => (value === '912' ? '99' : '999'),
      value: '12',
    })
    expect(controller.model().complete).toBe(false)
    input.setSelectionRange(0, 0)
    beforeInput('insertFromPaste', '9x')
    expect(request).not.toHaveBeenCalled()
    expect(controller.model().complete).toBe(false)
  })

  it('deletes only once when Backspace shortens the mask', () => {
    const { input, request, beforeInput } = setup({
      mask: (value) => (value.length > 1 ? '99' : '9'),
      value: '12',
    })
    expect(input.value).toBe('12')
    input.setSelectionRange(2, 2)
    beforeInput('deleteContentBackward')
    expect(input.value).toBe('1')
    expect(input.selectionStart).toBe(1)
    expect(request).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledWith('1', expect.objectContaining({ reason: 'input-clear' }))
  })

  it('maps a deletion caret past a removed separator using the remaining slots', () => {
    const { input, beforeInput } = setup({
      mask: (value) => (value.length > 3 ? '99-99' : '999'),
      value: '1234',
    })
    expect(input.value).toBe('12-34')
    input.setSelectionRange(3, 4)
    beforeInput('deleteContentBackward')
    expect(input.value).toBe('124')
    expect(input.selectionStart).toBe(2)
  })

  it('fits the retained prefix when the new mask loses multiple slots', () => {
    const { input, hidden, beforeInput, request } = setup({
      mask: (value) => (value.length > 3 ? '9999' : '99'),
      value: '1234',
    })
    expect(input.value).toBe('1234')
    input.setSelectionRange(4, 4)
    beforeInput('deleteContentBackward')
    expect(request).toHaveBeenCalledWith('12', expect.objectContaining({ complete: true }))
    expect(input.value).toBe('12')
    expect(hidden.value).toBe('12')
    expect(input.selectionStart).toBe(2)
  })

  it.each(['insertText', 'insertFromPaste'])(
    'keeps the current mask for a separator-only %s over selected digits',
    (type) => {
      const { input, request, beforeInput, params } = setup({
        mask: (value) => (value.length > 2 ? '99-99' : '99'),
        value: '1234',
      })
      expect(input.value).toBe('12-34')
      input.setSelectionRange(3, 5)
      beforeInput(type, '-')
      expect(input.value).toBe('12-34')
      expect(request).not.toHaveBeenCalled()
      expect(params().onInvalid).not.toHaveBeenCalled()
    },
  )

  it('keeps the unselected suffix when replacement shortens the mask', () => {
    const { input, request, beforeInput } = setup({
      mask: (value) => (value.length > 3 ? '999-999' : '999'),
      value: '123456',
    })
    expect(input.value).toBe('123-456')
    input.setSelectionRange(1, 6)
    beforeInput('insertText', '9')
    expect(input.value).toBe('196')
    expect(input.selectionStart).toBe(2)
    expect(request).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledWith('196', expect.objectContaining({ complete: true }))
  })

  it.each(['paste', 'autofill'])('expands a short mask during %s', (method) => {
    const { input, hidden, request, beforeInput, nativeInput, params } = setup({
      mask: (value) => (value.length > 3 ? '999-999' : '999'),
    })
    if (method === 'paste') beforeInput('insertFromPaste', '123456')
    else nativeInput('123456')
    expect(input.value).toBe('123-456')
    expect(input.selectionStart).toBe(7)
    expect(hidden.value).toBe('123456')
    expect(request).toHaveBeenCalledTimes(1)
    expect(params().onInvalid).not.toHaveBeenCalled()
    expect(params().onComplete).toHaveBeenCalledTimes(1)
  })

  it('expands a full mask when typing a digit between existing digits', () => {
    const { input, beforeInput, params } = setup({
      mask: (value) => (value.length > 3 ? '99-99' : '999'),
      value: '123',
    })
    input.setSelectionRange(1, 1)
    beforeInput('insertText', '9')
    expect(input.value).toBe('19-23')
    expect(input.selectionStart).toBe(2)
    expect(params().onInvalid).not.toHaveBeenCalled()
  })

  it.each(['beforeinput', 'input'])('preserves a full mask on overflow via %s', (method) => {
    const { input, request, params, beforeInput, render } = setup({ mask: '999', value: '123' })
    input.setSelectionRange(1, 1)
    if (method === 'beforeinput') beforeInput('insertText', '9')
    else {
      input.value = '1923'
      input.setSelectionRange(2, 2)
      input.dispatchEvent(
        new InputEvent('input', { inputType: 'insertText', data: '9', bubbles: true }),
      )
      render()
    }
    expect(input.value).toBe('123')
    expect(input.selectionStart).toBe(1)
    expect(request).not.toHaveBeenCalled()
    expect(params().onInvalid).toHaveBeenCalledTimes(1)
    expect(params().onInvalid).toHaveBeenCalledWith(
      '1923',
      expect.objectContaining({ reason: 'input-change' }),
    )
  })

  it('distinguishes a shorter native replacement with rejected text from deletion', () => {
    const { input, request, nativeInput, params } = setup({ mask: '9999', value: '1234' })
    nativeInput('123', 'deleteContentBackward')
    expect(input.value).toBe('123')
    expect(request.mock.calls[0][1].reason).toBe('input-clear')
    expect(params().onInvalid).not.toHaveBeenCalled()
    nativeInput('1x', 'insertReplacementText')
    expect(input.value).toBe('1')
    expect(request.mock.calls[1][1].reason).toBe('input-change')
    expect(params().onInvalid).toHaveBeenCalledTimes(1)
    expect(params().onInvalid).toHaveBeenCalledWith(
      '1x',
      expect.objectContaining({ reason: 'input-change' }),
    )
  })

  it('accepts a native replacement after a prevented Backspace and undoes it once', () => {
    const { input, state, beforeInput, nativeInput, typeText } = setup({ mask: '9999' })
    typeText('123')
    expect(beforeInput('deleteContentBackward')).toBe(true)
    expect(input.value).toBe('12')
    nativeInput('456', 'insertReplacementText')
    expect(state.value).toBe('456')
    expect(input.value).toBe('456')
    beforeInput('historyUndo')
    expect(input.value).toBe('12')
    beforeInput('historyRedo')
    expect(input.value).toBe('456')
  })

  it('leaves native undo to an active composition without consuming edit history', () => {
    const { input, state, beforeInput, typeText, render } = setup({ mask: '9999' })
    typeText('12')
    input.dispatchEvent(new CompositionEvent('compositionstart'))
    input.value = '12３'
    const prevented = beforeInput('historyUndo')
    expect(state.value).toBe('12')
    expect(prevented).toBe(false)
    input.dispatchEvent(new CompositionEvent('compositionend', { data: '' }))
    render()
    expect(input.value).toBe('12')
    beforeInput('historyUndo')
    expect(input.value).toBe('1')
  })

  it('accepts a plain input event from autofill after a prevented Backspace', () => {
    const { input, state, beforeInput, render, typeText } = setup({ mask: '9999' })
    typeText('123')
    beforeInput('deleteContentBackward')
    expect(input.value).toBe('12')
    input.value = '456'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    render()
    expect(state.value).toBe('456')
    expect(input.value).toBe('456')
  })

  it('does not replay an uncancelable edit over an unrelated replacement', () => {
    const { input, state, beforeInput, nativeInput, typeText } = setup({ mask: '9999' })
    typeText('12')
    expect(beforeInput('insertText', '3', false)).toBe(false)
    nativeInput('456', 'insertReplacementText')
    expect(state.value).toBe('456')
    expect(input.value).toBe('456')
  })

  it('drops an uncancelable edit when composition starts', () => {
    const { input, state, beforeInput, nativeInput, typeText } = setup({ mask: '9999' })
    typeText('12')
    expect(beforeInput('insertText', '3', false)).toBe(false)
    input.dispatchEvent(new CompositionEvent('compositionstart'))
    input.dispatchEvent(new CompositionEvent('compositionend', { data: '' }))
    nativeInput('124', 'insertText')
    expect(state.value).toBe('124')
    expect(input.value).toBe('124')
  })

  it('conforms an autofill without beforeinput and puts the caret at the end', () => {
    const { input, state, request, nativeInput } = setup({ mask: '+1 (999) 999-9999' })
    nativeInput('+1 617 253 5702')
    expect(state.value).toBe('6172535702')
    expect(input.value).toBe('+1 (617) 253-5702')
    expect(input.selectionStart).toBe(input.value.length)
    expect(request.mock.calls[0][1].reason).toBe('input-change')
  })

  it('makes an edit whose `beforeinput` cannot be cancelled once, at its caret', () => {
    const { input, state, request, typeText, beforeInput } = setup()
    typeText('5551')
    request.mockClear()
    const native = (inputType: string, start: number, end: number, data: string | null) => {
      expect(beforeInput(inputType, data, false)).toBe(false)
      input.value = input.value.slice(0, start) + (data ?? '') + input.value.slice(end)
      input.setSelectionRange(start + (data ?? '').length, start + (data ?? '').length)
      input.dispatchEvent(new InputEvent('input', { inputType, data, bubbles: true }))
    }
    input.setSelectionRange(2, 2)
    native('insertText', 2, 2, '5')
    expect(state.value).toBe('55551')
    expect(input.value).toBe('(555) 51')
    expect(input.selectionStart).toBe(3)
    input.setSelectionRange(6, 6)
    native('deleteContentBackward', 5, 6, null)
    expect(state.value).toBe('5551')
    expect(input.value).toBe('(555) 1')
    expect(request).toHaveBeenCalledTimes(2)
  })

  it('keeps the caret of an `input` that no `beforeinput` came before', () => {
    const { input, state, typeText } = setup()
    typeText('5551')
    input.value = '(5555) 1'
    input.setSelectionRange(3, 3)
    input.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: '5' }))
    expect(state.value).toBe('55551')
    expect(input.selectionStart).toBe(3)
  })

  it('composes from the saved text and inserts the committed data once', () => {
    const { input, state, request, typeText } = setup()
    typeText('55')
    request.mockClear()
    input.dispatchEvent(new CompositionEvent('compositionstart'))
    const composing = new InputEvent('beforeinput', {
      inputType: 'insertCompositionText',
      data: '５',
      cancelable: false,
    })
    expect(input.dispatchEvent(composing)).toBe(true)
    input.value = '(55５５５'
    input.dispatchEvent(new InputEvent('input', { inputType: 'insertCompositionText' }))
    expect(request).not.toHaveBeenCalled()
    input.dispatchEvent(new CompositionEvent('compositionend', { data: '５' }))
    expect(state.value).toBe('555')
    expect(input.value).toBe('(555')
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('writes the saved text back for an empty composition', () => {
    const { input, typeText } = setup()
    typeText('55')
    input.setSelectionRange(1, 1)
    input.dispatchEvent(new CompositionEvent('compositionstart'))
    input.value = '(x55'
    input.dispatchEvent(new CompositionEvent('compositionend', { data: '' }))
    expect(input.value).toBe('(55')
    expect(input.selectionStart).toBe(1)
  })

  it.skipIf(!isJSDOM)('on Android, writes its own text back when Backspace deleted again', () => {
    vi.spyOn(platform.os, 'android', 'get').mockReturnValue(true)
    const { input, state, typeText, beforeInput } = setup()
    typeText('5551')
    beforeInput('deleteContentBackward')
    expect(input.value).toBe('(555')
    input.value = '(55'
    input.dispatchEvent(new InputEvent('input', { inputType: 'deleteContentBackward' }))
    expect(input.value).toBe('(555')
    expect(state.value).toBe('555')
  })

  it.skipIf(!isJSDOM)(
    'undoes and redoes with Ctrl+Z and Ctrl+Shift+Z outside Apple platforms',
    () => {
      vi.spyOn(platform.os, 'mac', 'get').mockReturnValue(false)
      const { input, typeText, key } = setup()
      typeText('555')
      expect(key({ code: 'KeyZ', key: 'z', ctrlKey: true })).toBe(true)
      expect(input.value).toBe('(55')
      expect(key({ code: 'KeyZ', key: 'Z', ctrlKey: true, shiftKey: true })).toBe(true)
      expect(input.value).toBe('(555')
      expect(key({ code: 'KeyZ', key: 'z', metaKey: true })).toBe(false)
    },
  )

  it.skipIf(!isJSDOM)('uses Meta on macOS', () => {
    vi.spyOn(platform.os, 'mac', 'get').mockReturnValue(true)
    const { input, typeText, key } = setup()
    typeText('55')
    expect(key({ code: 'KeyZ', key: 'z', ctrlKey: true })).toBe(false)
    expect(key({ code: 'KeyZ', key: 'я', metaKey: true })).toBe(true)
    expect(input.value).toBe('(5')
  })

  it('handles historyUndo and prevents it with nothing to undo', () => {
    const { input, beforeInput, typeText } = setup()
    expect(beforeInput('historyUndo')).toBe(true)
    typeText('5')
    expect(beforeInput('historyUndo')).toBe(true)
    expect(input.value).toBe('')
    expect(beforeInput('historyRedo')).toBe(true)
    expect(input.value).toBe('(5')
  })

  it('requests the default value on a form reset and writes both inputs back', async () => {
    const { input, hidden, form, request, typeText, render } = setup({ defaultValue: '555' })
    typeText('1')
    request.mockClear()
    form.reset()
    vi.advanceTimersByTime(0)
    render()
    vi.runAllTimers()
    expect(request.mock.calls[0][0]).toBe('555')
    expect(request.mock.calls[0][1].reason).toBe('form-reset')
    expect(input.value).toBe('(555')
    expect(hidden.value).toBe('555')
  })

  it('leaves both inputs alone when the reset request disposes the controller', () => {
    const { controller, form, input, hidden, request } = setup({ value: '123' })
    request.mockImplementationOnce(() => {
      controller.dispose()
      input.value = 'new owner'
      hidden.value = 'new owner'
    })
    form.reset()
    vi.runAllTimers()
    expect(request).toHaveBeenCalledTimes(1)
    expect(input.value).toBe('new owner')
    expect(hidden.value).toBe('new owner')
  })

  it('keeps the value when the reset is prevented', async () => {
    const { input, form, request, typeText } = setup({ defaultValue: '555' })
    typeText('12')
    request.mockClear()
    form.addEventListener('reset', (event) => event.preventDefault())
    form.reset()
    vi.advanceTimersByTime(0)
    vi.runAllTimers()
    expect(request).not.toHaveBeenCalled()
    expect(input.value).toBe('(12')
  })

  it('reports an outside value that conforms differently once', () => {
    const { state, request, render } = setup()
    state.ignore = true
    state.value = '5551234567x'
    render()
    render()
    expect(request).toHaveBeenCalledTimes(1)
    expect(request.mock.calls[0][0]).toBe('5551234567')
    expect(request.mock.calls[0][1].reason).toBe('none')
  })

  it('formats a value from outside and clears the history', () => {
    const { input, state, typeText, render, key } = setup()
    typeText('5')
    state.value = '123'
    render()
    expect(input.value).toBe('(123')
    expect(input.selectionStart).toBe(4)
    key({ code: 'KeyZ', ctrlKey: true })
    expect(input.value).toBe('(123')
  })

  it('settles a function mask in two passes', () => {
    const { input, typeText } = setup({ mask: card })
    typeText('378282246310005')
    expect(input.value).toBe('3782 822463 10005')
  })

  it('warns when a function mask is still changing after two passes', () => {
    let flip = false
    const unstable = () => {
      flip = !flip
      return flip ? '999-999' : '99-9999'
    }
    const { typeText } = setup({ mask: unstable })
    typeText('12')
    expect(warnSpy.mock.calls.some((call) => String(call[0]).includes('two passes'))).toBe(true)
  })

  it('conforms a text present at registration', () => {
    const request = vi.fn()
    const params = baseParams({ request })
    const controller = new MaskedInputController(() => params)
    const input = document.createElement('input')
    input.value = '555-1'
    document.body.append(input)
    controller.registerInput(input)
    controller.connect()
    expect(request).toHaveBeenCalledTimes(1)
    expect(request.mock.calls[0][0]).toBe('5551')
    expect(request.mock.calls[0][1].reason).toBe('input-change')
  })

  it('warns one tick after connecting without an Input', () => {
    const params = baseParams()
    const controller = new MaskedInputController(() => params)
    controller.connect()
    expect(warnSpy).not.toHaveBeenCalled()
    vi.runAllTimers()
    expect(
      warnSpy.mock.calls.some((call) => String(call[0]).includes('no `MaskedInput.Input`')),
    ).toBe(true)
    controller.dispose()
  })

  it('removes every listener on dispose and stays disposable', () => {
    const { controller, input } = setup()
    controller.dispose()
    controller.dispose()
    const event = new InputEvent('beforeinput', {
      inputType: 'insertText',
      data: '5',
      cancelable: true,
    })
    expect(input.dispatchEvent(event)).toBe(true)
  })
})
