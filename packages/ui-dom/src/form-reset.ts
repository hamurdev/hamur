import type { AnyInstance } from '@hamur/ui-core/primitive/index'
import { addEventListener } from '@hamur/ui-utils/addEventListener'
import { closest, getTarget } from '@hamur/ui-utils/shadowDom'

/** Controlled values in the order used by form reset and browser state restoration. */
export class FormControlState {
  protected readonly keys: string[]
  #cancelAutofill?: () => void

  constructor(protected readonly instance: AnyInstance) {
    const { options } = instance.primitive
    this.keys = Object.keys(options).filter((key) => options[key].controlled)
  }

  protected flushReset(controls: object[]) {
    this.#cancelAutofill?.()
    return controls.some(flushFormReset)
  }

  protected state() {
    const state = this.instance.state as Record<string, unknown>
    return JSON.stringify(this.keys.map((key) => state[key]))
  }

  /** Read the values in the same order as the state passed to setFormValue. */
  restore(state: unknown, pending: Record<string, unknown> = {}, mode?: string) {
    if (typeof state !== 'string') return
    // Autocomplete supplies raw text, even when it happens to be valid JSON.
    if (mode === 'autocomplete') {
      const api = this.instance.api as { autofill?(value: string): (() => void) | undefined }
      this.#cancelAutofill = api.autofill?.(state)
      return
    }
    let values: unknown
    try {
      values = JSON.parse(state)
    } catch {
      return
    }
    if (!Array.isArray(values) || values.length !== this.keys.length) return
    this.#cancelAutofill?.()
    this.keys.forEach((key, index) => (pending[key] = values[index]))
    return pending
  }
}

/** The forms whose controls a Save Bar resets: a custom element does not reset itself there. */
export const heldForms = new WeakMap<object, number>()

const pendingByControl = new WeakMap<object, () => void>()

/** The browser calls a form-associated custom element only after accepting the reset. */
export function flushFormReset(control: object) {
  const commit = pendingByControl.get(control)
  if (!commit) return false
  commit()
  return true
}

/**
 * An ancestor can still cancel a reset after the form's listeners run. Wait for the browser's
 * formResetCallback when available, or check defaultPrevented in the next task.
 */
class ResetBinding {
  #target: Node | null = null
  #tree: Node | null = null
  #control: object | null = null
  #stop: (() => void) | null = null
  #owner: (() => HTMLFormElement | null) | undefined
  readonly #timeouts = new Set<ReturnType<typeof setTimeout>>()

  readonly #onReset: (event: Event) => void

  constructor(onReset: (event: Event) => void) {
    this.#onReset = onReset
  }

  /** Whether a reset happened that an ancestor could still have canceled. */
  get waiting() {
    return this.#timeouts.size > 0
  }

  protected listen(
    target: Node | null,
    control: object | null = null,
    owner?: () => HTMLFormElement | null,
    tree: Node | null = null,
  ) {
    this.#owner = owner
    if (this.#target === target && this.#control === control && this.#tree === tree) return
    // A render can follow a move after the new owner has already dispatched its reset.
    // Keep that work for the same control and check its owner again at commit.
    if (!owner || control !== this.#control) {
      if (this.#control) pendingByControl.delete(this.#control)
      this.#timeouts.forEach(clearTimeout)
      this.#timeouts.clear()
    }
    this.#stop?.()
    this.#control = control
    this.#target = target
    this.#tree = tree
    const watch = (node: Node | null) =>
      node && addEventListener(node, 'reset', this.#handleReset, true)
    const direct = watch(target)
    const delegated = watch(tree)
    this.#stop = () => {
      direct?.()
      delegated?.()
    }
  }

  dispose() {
    this.listen(null)
  }

  get #form() {
    return this.#owner ? this.#owner() : this.#target
  }

  #handleReset = (event: Event) => {
    // When the whole form moves into a different tree only its direct listener sees the reset.
    if (
      this.#tree &&
      event.currentTarget !== this.#tree &&
      event.composedPath().includes(this.#tree)
    )
      return
    const form = getTarget(event)
    if (form !== this.#form) return
    // A later cancelled reset must not replace an earlier accepted one.
    const control = this.#control
    const commit = () => {
      if (control && pendingByControl.get(control) === commit) {
        pendingByControl.delete(control)
      }
      clearTimeout(timeout)
      this.#timeouts.delete(timeout)
      if (!event.defaultPrevented && this.#form === form) this.#onReset(event)
    }
    if (control) pendingByControl.set(control, commit)
    const timeout = setTimeout(commit, 0)
    this.#timeouts.add(timeout)
  }
}

export class DynamicFormReset extends ResetBinding {
  /** Resolve the current owner at reset time for controls that can change forms without rebinding. */
  follow(control: Element | null, owner: () => HTMLFormElement | null) {
    this.listen(control?.getRootNode() ?? null, control, owner)
  }
}

export class FormReset extends ResetBinding {
  /** Watches the form that owns `input`; `null` lets go. */
  sync(input: { readonly form: HTMLFormElement | null } | null | undefined) {
    this.watch(input?.form ?? null, input, input as HTMLInputElement | null | undefined)
  }

  /** Watches `form`; another form, or `null`, drops the reset that waits. */
  watch(form: HTMLFormElement | null, control?: object | null, owned?: HTMLInputElement | null) {
    // An input can move or gain a form attribute without a render.
    const tree = owned?.getRootNode?.()
    this.listen(form, control, tree ? () => owned!.form : undefined, tree)
  }
}

export function formOwner(root: Element, id?: string, input?: HTMLInputElement | null) {
  const native = (root as HTMLInputElement).form
  // Form-associated custom elements reflect attribute changes before their next render.
  if ((root.constructor as { formAssociated?: boolean }).formAssociated) {
    const own = root.getAttribute('form')
    if (own == null) return native
    id = own
  }
  if (id == null) {
    if (input && (input.form || input.hasAttribute('form'))) return input.form
    if (native === null && root.hasAttribute('form')) return null
    return native?.tagName === 'FORM' ? native : closest(root, 'form')
  }
  if (!id) return null
  const form = (root.getRootNode() as Document | ShadowRoot).getElementById?.(id)
  return form?.tagName === 'FORM' ? (form as HTMLFormElement) : null
}

export class RootFormReset extends DynamicFormReset {
  bind(root: Element | null, id?: string, input?: HTMLInputElement | null) {
    this.follow(root, () => root && formOwner(root, id, input))
  }
}

export function onFormSubmit(
  control: Element,
  owner: () => HTMLFormElement | null,
  submit: (event: Event) => void,
) {
  return addEventListener(
    control.getRootNode() as Document | ShadowRoot,
    'submit',
    (event: Event) => {
      if (getTarget(event) === owner()) submit(event)
    },
    true,
  )
}
