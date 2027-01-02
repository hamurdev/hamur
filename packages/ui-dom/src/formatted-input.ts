import {
  MASKED_INPUT_DELETE_TYPES,
  MASKED_INPUT_INSERT_TYPES,
  MaskedInputHistory,
  getMaskedInputHistoryAction,
} from '@hamur/ui-core/masked-input'
import { REASONS } from '@hamur/ui-core/events'
import { isComposingKeyEvent } from '@hamur/ui-core/hotkeys'
import { isTypedInput } from '@hamur/ui-core/combobox'
import type { MaskedInputHistorySnapshot } from '@hamur/ui-core'
import { ownerDocument } from '@hamur/ui-utils/owner'
import { platform } from '@hamur/ui-utils/platform'
import { activeElement } from '@hamur/ui-utils/shadowDom'
import { warn } from '@hamur/ui-utils/warn'
import { FormReset } from './form-reset'
import { Timeout } from './popups/timeout'

export type FormattedInputChangeReason =
  | typeof REASONS.inputChange
  | typeof REASONS.inputClear
  | typeof REASONS.inputPaste
  | typeof REASONS.formReset
  | typeof REASONS.none

export type FormattedInputInvalidReason = typeof REASONS.inputChange | typeof REASONS.inputPaste

export interface FormattedInputSnapshot<Value> {
  value: Value
  text: string
  selectionStart: number
  selectionEnd: number
}

export interface FormattedInputResult<Value, Context> extends FormattedInputSnapshot<Value> {
  invalid: string | null
  context: Context
}

export interface FormattedInputFallbackResult<Value, Context> extends FormattedInputResult<
  Value,
  Context
> {
  reason: FormattedInputChangeReason
}

export interface FormattedInputFallbackOptions<Value> {
  value: Value
  previousText: string
  previousSelectionStart: number
  previousSelectionEnd: number
  text: string
  /** The caret the browser left in `text`. */
  caret: number
  /** The type of the `input` event, `''` for one without (autofill). */
  inputType: string
  typed: boolean
  registration: boolean
}

export interface FormattedInputView<Value> {
  value: Value
  text: string
  formValue: string
}

export interface FormattedInputParams<Value, ChangeDetails, InvalidDetails> {
  value: unknown
  disabled: boolean
  readOnly: boolean
  controlled: boolean
  hasValueChangeHandler: boolean
  request(value: Value, details: ChangeDetails): void
  onInvalid(attempted: string, details: InvalidDetails): void
  setFocused(focused: boolean): void
}

export interface FormattedInputModel<Value, Context, ChangeDetails, InvalidDetails> {
  controlledWarning: string
  noInputWarning: string
  view(): FormattedInputView<Value>
  edit(
    base: FormattedInputSnapshot<Value>,
    inputType: string,
    data: string | null,
  ): FormattedInputResult<Value, Context>
  fallback(
    options: FormattedInputFallbackOptions<Value>,
  ): FormattedInputFallbackResult<Value, Context>
  focusText(
    snapshot: FormattedInputSnapshot<Value>,
  ): { text: string; selectionStart: number; selectionEnd: number } | null
  blurText(snapshot: FormattedInputSnapshot<Value>, event: FocusEvent): string | null
  historyKey(snapshot: FormattedInputSnapshot<Value>): string
  fromHistory(snapshot: MaskedInputHistorySnapshot): FormattedInputResult<Value, Context>
  outside(view: FormattedInputView<Value>): ChangeDetails
  reset(event: Event): { value: Value; details: ChangeDetails } | null
  changeDetails(
    reason: FormattedInputChangeReason,
    event: Event | undefined,
    result: FormattedInputResult<Value, Context>,
  ): ChangeDetails
  invalidDetails(reason: FormattedInputInvalidReason, event: Event | undefined): InvalidDetails
  applied?(
    result: FormattedInputResult<Value, Context>,
    before: FormattedInputSnapshot<Value>,
    reason: FormattedInputChangeReason,
    event: Event | undefined,
    changed: boolean,
  ): void
  writtenBack?(): void
}

type ApplyKind = 'edit' | 'history'
type ApplyResult = 'kept' | 'canceled' | 'unchanged'

/** An edit whose `beforeinput` could not be cancelled: made at the `input`, from where it started. */
interface Uncanceled<Value> {
  base: FormattedInputSnapshot<Value>
  inputType: string
  data: string | null
  reason: FormattedInputChangeReason
}

interface Expected<Value> {
  value: Value
  kind: ApplyKind
  before: FormattedInputSnapshot<Value>
}

export class FormattedInputController<
  Value,
  Context,
  ChangeDetails extends { isCanceled: boolean },
  InvalidDetails,
> {
  private input: HTMLInputElement | null = null
  private hidden: HTMLInputElement | null = null
  private boundInput: HTMLInputElement | null = null
  private inputListeners: AbortController | null = null
  private connected = false
  private focusedState = false
  /** The input a composition runs in: a removed one ends without `compositionend` in Chromium. */
  #composingInput: HTMLInputElement | null = null
  #compositionBase: FormattedInputSnapshot<Value> | null = null
  #pending:
    | Uncanceled<Value>
    | { inputType: string; selectionStart: number; selectionEnd: number }
    | null = null
  #written: { text: string; selectionStart: number; selectionEnd: number } | null = null
  #current: { value: Value } | null = null
  #expected: Expected<Value> | null = null
  #flushedValue: { value: Value } | null = null
  #reportedOutside: { value: unknown } | null = null
  #history = new MaskedInputHistory()
  #versionCount = 0
  readonly #formReset = new FormReset((event) => this.#handleReset(event))
  #writeBackTimeout = new Timeout()
  #noInputTimeout = new Timeout()

  constructor(
    private readonly getParams: () => FormattedInputParams<Value, ChangeDetails, InvalidDetails>,
    private readonly model: FormattedInputModel<Value, Context, ChangeDetails, InvalidDetails>,
  ) {}

  private get composing() {
    return this.#composingInput !== null && this.#composingInput === this.input
  }

  get focused() {
    return this.focusedState
  }

  get version() {
    return this.#versionCount
  }

  get element() {
    return this.input
  }

  get historySize() {
    return this.#history.size
  }

  clearHistory() {
    this.#history.clear()
  }

  currentValue(): Value {
    return this.#current ? this.#current.value : this.model.view().value
  }

  connect() {
    if (this.connected) {
      return
    }
    this.connected = true
    this.#bindInput()
    this.#formReset.sync(this.hidden)
    if (process.env.NODE_ENV !== 'production') {
      const params = this.getParams()
      if (params.controlled && !params.hasValueChangeHandler && !params.readOnly) {
        warn(this.model.controlledWarning)
      }
      this.#noInputTimeout.start(0, () => {
        if (this.connected && !this.input) {
          warn(this.model.noInputWarning)
        }
      })
    }
  }

  registerInput = (element: HTMLInputElement | null) => {
    if (element === this.input) {
      return
    }
    this.#pending = null
    this.input = element
    if (this.connected) {
      this.#bindInput()
    }
  }

  registerHidden = (element: HTMLInputElement | null) => {
    if (element === this.hidden) {
      return
    }
    this.hidden = element
    if (this.connected) {
      this.#formReset.sync(element)
    }
  }

  dispose() {
    this.connected = false
    this.inputListeners?.abort()
    this.inputListeners = null
    this.boundInput = null
    this.#formReset.dispose()
    this.#endComposition()
    this.#pending = null
    this.#expected = null
    this.#current = null
    this.#history.clear()
    this.#writeBackTimeout.clear()
    this.#noInputTimeout.clear()
  }

  #changed() {
    this.#versionCount += 1
  }

  #canEdit() {
    const params = this.getParams()
    return !params.disabled && !params.readOnly
  }

  flush() {
    if (!this.connected) {
      return
    }
    this.#formReset.sync(this.hidden)
    const params = this.getParams()
    // A lock can interrupt composition without a final compositionend.
    if (this.composing && (params.disabled || params.readOnly)) this.#endComposition()
    const view = this.model.view()
    const expected = this.#expected
    this.#expected = null
    this.#current = null
    const valueChanged = this.#flushedValue !== null && view.value !== this.#flushedValue.value
    this.#flushedValue = { value: view.value }

    if (
      params.value !== view.value &&
      (!this.#reportedOutside || params.value !== this.#reportedOutside.value) &&
      !expected
    ) {
      this.#reportedOutside = { value: params.value }
      params.request(view.value, this.model.outside(view))
    } else if (params.value === view.value) {
      this.#reportedOutside = null
    }

    if (expected) {
      const refused = view.value !== expected.value
      if (refused && view.value === expected.before.value) {
        this.#history.restore()
      } else if (refused && expected.kind === 'edit') {
        this.#history.drop()
      }
    } else if (valueChanged) {
      this.#history.clear()
    }

    const input = this.input
    if (!input || this.composing) {
      return
    }
    if (input.value === view.text) {
      this.#written = {
        text: input.value,
        selectionStart: input.selectionStart ?? 0,
        selectionEnd: input.selectionEnd ?? 0,
      }
      return
    }
    if (expected && view.text === expected.before.text) {
      this.write(view.text, expected.before.selectionStart, expected.before.selectionEnd)
    } else if (expected || this.isFocused()) {
      this.write(view.text, view.text.length, view.text.length)
    } else {
      this.write(view.text)
    }
  }

  isFocused() {
    const { input } = this
    return input !== null && activeElement(ownerDocument(input)) === input
  }

  write(text: string, selectionStart?: number, selectionEnd?: number) {
    const { input } = this
    if (!input) {
      return
    }
    if (input.value !== text) {
      input.value = text
    }
    if (selectionStart !== undefined) {
      input.setSelectionRange(selectionStart, selectionEnd ?? selectionStart)
    }
    this.#written = {
      text: input.value,
      selectionStart: input.selectionStart ?? 0,
      selectionEnd: input.selectionEnd ?? 0,
    }
  }

  #snapshot(): FormattedInputSnapshot<Value> {
    const input = this.input!
    return {
      value: this.currentValue(),
      text: input.value,
      selectionStart: input.selectionStart ?? 0,
      selectionEnd: input.selectionEnd ?? 0,
    }
  }

  #bindInput() {
    const { input } = this
    if (input === this.boundInput && this.inputListeners) {
      return
    }
    this.inputListeners?.abort()
    this.inputListeners = null
    this.boundInput = input
    if (!input) {
      return
    }
    const listeners = new AbortController()
    const { signal } = listeners
    this.inputListeners = listeners
    input.addEventListener('beforeinput', this.#handleBeforeInput, { signal })
    input.addEventListener('input', this.#handleInput, { signal })
    input.addEventListener('keydown', this.#handleKeyDown, { signal })
    input.addEventListener('compositionstart', this.#handleCompositionStart, { signal })
    input.addEventListener('compositionend', this.#handleCompositionEnd, { signal })
    input.addEventListener('focus', this.#handleFocus, { signal })
    input.addEventListener('blur', this.#handleBlur, { signal })
    this.#checkRegistrationText()
  }

  #checkRegistrationText() {
    const { input } = this
    if (!input) {
      return
    }
    const view = this.model.view()
    if (input.value === view.text) {
      this.#written = {
        text: input.value,
        selectionStart: input.selectionStart ?? 0,
        selectionEnd: input.selectionEnd ?? 0,
      }
      return
    }
    if (!this.#canEdit()) {
      this.write(view.text)
      return
    }
    this.#written = { text: view.text, selectionStart: 0, selectionEnd: 0 }
    this.#runFallback(undefined, false, true)
  }

  #handleBeforeInput = (event: InputEvent) => {
    const { input } = this
    if (!input || !this.connected || this.composing) {
      return
    }
    this.#pending = null
    if (event.defaultPrevented) return
    const type = event.inputType
    if (type === 'historyUndo' || type === 'historyRedo') {
      event.preventDefault()
      if (this.#canEdit()) {
        this.#runHistory(type === 'historyUndo' ? 'undo' : 'redo', event)
      }
      return
    }
    if (!MASKED_INPUT_INSERT_TYPES.has(type) && !MASKED_INPUT_DELETE_TYPES.has(type)) {
      return
    }
    if (!this.#canEdit()) {
      return
    }
    const data = event.data ?? event.dataTransfer?.getData('text/plain') ?? null
    const reason: FormattedInputChangeReason = MASKED_INPUT_INSERT_TYPES.has(type)
      ? type === 'insertFromPaste'
        ? REASONS.inputPaste
        : REASONS.inputChange
      : REASONS.inputClear
    if (!event.cancelable) {
      // A replacement's range is not the selection: the `input` is read for it.
      if (reason === REASONS.inputClear || (data !== null && type !== 'insertReplacementText')) {
        this.#pending = { base: this.#snapshot(), inputType: type, data, reason }
      }
      return
    }
    event.preventDefault()
    this.#runEdit(this.#snapshot(), type, data, reason, event)
    if (this.#written) {
      this.#pending = {
        inputType: type,
        selectionStart: this.#written.selectionStart,
        selectionEnd: this.#written.selectionEnd,
      }
    }
  }

  #handleInput = (event: Event) => {
    const { input } = this
    if (!input || !this.connected || this.composing) {
      return
    }
    // A canceled edit can have no matching input event before a later autofill.
    const { inputType } = event as InputEvent
    const pending = this.#pending?.inputType === inputType ? this.#pending : null
    this.#pending = null
    const written = this.#written
    if (written && input.value === written.text) {
      return
    }
    if (!this.#canEdit()) {
      if (written) {
        this.write(written.text, written.selectionStart, written.selectionEnd)
      }
      return
    }
    if (pending && 'base' in pending) {
      this.#runEdit(pending.base, inputType, pending.data, pending.reason, event)
      return
    }
    if (pending && inputType === 'deleteContentBackward' && written) {
      this.write(written.text, pending.selectionStart, pending.selectionEnd)
      return
    }
    this.#runFallback(event, pending !== null || isTypedInput(event.type, inputType), false)
  }

  #handleKeyDown = (event: KeyboardEvent) => {
    this.#pending = null
    if (event.defaultPrevented || this.composing || isComposingKeyEvent(event)) return
    const action = getMaskedInputHistoryAction({
      code: event.code,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
      apple: platform.os.mac || platform.os.ios,
    })
    if (!action || !this.#canEdit()) {
      return
    }
    event.preventDefault()
    this.#runHistory(action, event)
  }

  #handleCompositionStart = () => {
    const { input } = this
    if (!input || platform.os.android || !this.#canEdit()) {
      return
    }
    this.#pending = null
    this.#composingInput = input
    this.#compositionBase = this.#snapshot()
  }

  #endComposition() {
    this.#composingInput = null
    this.#compositionBase = null
  }

  #handleCompositionEnd = (event: CompositionEvent) => {
    const { input } = this
    const base = this.#compositionBase
    if (!this.composing || !input || !base) {
      return
    }
    this.#endComposition()
    const data = event.data ?? ''
    if (data === '' || !this.#canEdit()) {
      this.write(base.text, base.selectionStart, base.selectionEnd)
      return
    }
    this.#runEdit(base, 'insertText', data, REASONS.inputChange, event)
  }

  #handleFocus = () => {
    const { input } = this
    if (!input) {
      return
    }
    this.focusedState = true
    this.#changed()
    const params = this.getParams()
    if (!this.composing) {
      const next = this.model.focusText(this.#snapshot())
      if (next) {
        this.write(next.text, next.selectionStart, next.selectionEnd)
      }
    }
    params.setFocused(true)
  }

  #handleBlur = (event: FocusEvent) => {
    this.focusedState = false
    this.#pending = null
    this.#changed()
    const params = this.getParams()
    if (!this.composing && this.input) {
      const text = this.model.blurText(this.#snapshot(), event)
      if (text !== null) {
        this.write(text)
      }
    }
    params.setFocused(false)
  }

  #handleReset(event: Event) {
    this.#endComposition()
    const reset = this.model.reset(event)
    if (reset) {
      this.getParams().request(reset.value, reset.details)
    }
    this.#history.clear()
    if (!this.connected) return
    // The write-back reads the value the adapter renders, which can come after this task.
    this.#writeBackTimeout.start(0, () => this.writeBack())
  }

  private writeBack() {
    this.model.writtenBack?.()
    const view = this.model.view()
    if (this.input && !this.composing) {
      this.write(view.text)
    }
    if (this.hidden && this.hidden.value !== view.formValue) {
      this.hidden.value = view.formValue
    }
    this.#history.clear()
  }

  #runEdit(
    base: FormattedInputSnapshot<Value>,
    inputType: string,
    data: string | null,
    reason: FormattedInputChangeReason,
    event: Event,
  ) {
    const result = this.model.edit(base, inputType, data)
    this.apply(result, reason, event, 'edit', base)
  }

  #runFallback(event: Event | undefined, typed: boolean, registration: boolean) {
    const { input } = this
    if (!input) {
      return
    }
    const written = this.#written
    const current = this.currentValue()
    const previousText = written?.text ?? this.model.view().text
    const base: FormattedInputSnapshot<Value> = {
      value: current,
      text: previousText,
      selectionStart: written?.selectionStart ?? previousText.length,
      selectionEnd: written?.selectionEnd ?? previousText.length,
    }
    const result = this.model.fallback({
      value: current,
      previousText,
      previousSelectionStart: base.selectionStart,
      previousSelectionEnd: base.selectionEnd,
      text: input.value,
      caret: input.selectionStart ?? input.value.length,
      inputType: (event as InputEvent | undefined)?.inputType ?? '',
      typed,
      registration,
    })
    this.apply(result, result.reason, event, 'edit', base)
  }

  #runHistory(action: 'undo' | 'redo', event: Event) {
    const entry = action === 'undo' ? this.#history.peekUndo() : this.#history.peekRedo()
    if (!entry || !this.input) {
      return
    }
    const result = this.apply(
      this.model.fromHistory(action === 'undo' ? entry.before : entry.after),
      REASONS.inputChange,
      event,
      'history',
      this.#snapshot(),
    )
    if (result !== 'canceled') {
      if (action === 'undo') {
        this.#history.undo()
      } else {
        this.#history.redo()
      }
    }
  }

  private apply(
    next: FormattedInputResult<Value, Context>,
    reason: FormattedInputChangeReason,
    event: Event | undefined,
    kind: ApplyKind,
    before: FormattedInputSnapshot<Value>,
  ): ApplyResult {
    const params = this.getParams()
    if (
      next.invalid !== null &&
      (reason === REASONS.inputChange || reason === REASONS.inputPaste)
    ) {
      params.onInvalid(next.invalid, this.model.invalidDetails(reason, event))
    }

    if (next.value === before.value) {
      this.write(next.text, next.selectionStart, next.selectionEnd)
      this.model.applied?.(next, before, reason, event, false)
      return 'unchanged'
    }

    const details = this.model.changeDetails(reason, event, next)
    params.request(next.value, details)
    if (details.isCanceled) {
      this.write(before.text, before.selectionStart, before.selectionEnd)
      return 'canceled'
    }
    this.write(next.text, next.selectionStart, next.selectionEnd)
    const input = this.input
    if (!input || input.value !== next.text) {
      return 'kept'
    }
    this.#current = { value: next.value }
    if (!this.#expected) {
      this.#history.save()
    }
    this.#expected = {
      value: next.value,
      kind,
      before: this.#expected?.before ?? before,
    }
    this.#changed()
    if (kind === 'edit') {
      this.#history.push({
        before: {
          value: this.model.historyKey(before),
          selectionStart: before.selectionStart,
          selectionEnd: before.selectionEnd,
        },
        after: {
          value: this.model.historyKey(next),
          selectionStart: next.selectionStart,
          selectionEnd: next.selectionEnd,
        },
      })
    }
    this.model.applied?.(next, before, reason, event, true)
    return 'kept'
  }
}
