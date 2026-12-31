import type { Props } from '@hamur/ui-core'
import { contains } from '@hamur/ui-utils/shadowDom'

export interface RadioGroupInputsParams {
  /** The input the group currently forwards (the group's own ref). */
  getCurrent(): HTMLInputElement | null
  /**
   * Applies a ref to the forwarded input: the group's own ref merged with the `inputRef` prop. Its
   * identity changes with the prop, which makes the group apply the current input again.
   */
  forward: ((input: HTMLInputElement | null) => unknown) | null | undefined
}

/**
 * Decides which radio's hidden input the group forwards through its `inputRef`: the checked one,
 * else the first enabled one. Every radio registers its input; the registry on the Field
 * (`validation.registeredInputs`) stays authoritative for validation and form-value projection,
 * so this class never writes the Field's input ref: a stale, unmounted radio left there would
 * become the Field's fallback once the registry empties and keep blocking submission.
 */
export class RadioGroupInputs {
  private lastForward: RadioGroupInputsParams['forward']

  constructor(private getParams: () => RadioGroupInputsParams) {
    this.lastForward = getParams().forward
  }

  /** Forwards `input`, unless it is the one already forwarded through the same ref. */
  setInput = (input: HTMLInputElement | null) => {
    const { getCurrent, forward } = this.getParams()
    if (getCurrent() === input && this.lastForward === forward) {
      return
    }

    this.lastForward = forward
    void forward?.(input)
  }

  /** Forwards the current input again, after the group's `inputRef` prop changed. */
  sync() {
    this.inputs.sync()
  }

  private readonly inputs = radioInputSelection(() => this.getParams().getCurrent(), this.setInput)
  register = this.inputs.register

  forwardFallback(checkedValue: unknown) {
    if (checkedValue == null) this.inputs.reset()
  }
}

/** Input selection shared by the standalone registry and the primitive's callback and object refs. */
export function radioInputSelection(
  current: () => HTMLInputElement | null,
  setInput: (input: HTMLInputElement | null) => void,
) {
  const inputs = new Set<HTMLInputElement>()
  return {
    sync: () => setInput(current()),
    register(input: HTMLInputElement | null) {
      if (!input) return undefined
      inputs.add(input)
      if (!input.disabled) {
        const active = current()
        if (input.checked || !active || active.disabled) setInput(input)
      }
      // A radio may have become the forwarded one since it was registered.
      return () => {
        inputs.delete(input)
        if (current() === input) setInput(null)
      }
    },
    reset() {
      for (const input of inputs) if (!input.disabled) return setInput(input)
    },
  }
}

export interface RadioGroupRootOptions {
  /** The `id` prop (not the generated one). */
  id: string | undefined
  labelledBy: string | undefined
  disabled: boolean | undefined
  readOnly: boolean | undefined
  required: boolean | undefined
  /** Whether Field validates on blur. */
  validateOnBlur: boolean
  checkedValue: unknown
  setTouched(touched: boolean): void
  setFieldTouched(touched: boolean): void
  setFieldFocused(focused: boolean): void
  commitValidation(value: unknown): void
}

export function getRadioGroupRootProps(options: RadioGroupRootOptions): Props {
  const { id, labelledBy, disabled, readOnly, required } = options
  return {
    id,
    role: 'radiogroup',
    'aria-required': required || undefined,
    'aria-disabled': disabled || undefined,
    'aria-readonly': readOnly || undefined,
    'aria-labelledby': labelledBy,
    onBlur(event: any) {
      if (!contains(event.currentTarget, event.relatedTarget)) {
        options.setTouched(false)
        options.setFieldTouched(true)
        options.setFieldFocused(false)

        if (options.validateOnBlur) {
          options.commitValidation(options.checkedValue)
        }
      }
    },
    // An arrow key is about to move focus to another radio, which selects it.
    onKeyDownCapture(event: any) {
      if (event.key.startsWith('Arrow')) {
        options.setTouched(true)
      }
    },
  }
}
