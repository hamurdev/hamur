import { REASONS } from '@hamur/ui-core/events'
import {
  getTextareaAutosizeInitialRows,
  getTextareaAutosizeBounds,
  getTextareaAutosizeExtra,
  getTextareaAutosizeMeasureText,
  getTextareaAutosizeOwnedStyle,
  normalizeTextareaAutosizeRows,
} from '@hamur/ui-core/textarea-autosize'
import type { TextareaAutosizeActions } from '@hamur/ui-core'
import { ownerDocument, ownerWindow } from '@hamur/ui-utils/owner'
import { warn } from '@hamur/ui-utils/warn'
import { defineOptions, opt } from '@hamur/ui-core/primitive/options'
import { definePrimitive } from '@hamur/ui-core/primitive/define'
import { fieldControl } from '@hamur/ui-core/primitive/capabilities'
import type { AnyInstance, ResolvedOptions, PartTree } from '@hamur/ui-core/primitive/index'
import { getTarget } from '@hamur/ui-utils/shadowDom'
import { Frame, Timeout } from './popups/timeout'
import { TEXT_STYLE_PROPERTIES, copyStyle } from './text-style'

export interface TextareaAutosizeControllerParams {
  minRows: number
  maxRows: number
  onHeightChange?: ((height: number) => void) | undefined
  style?: Readonly<Record<string, unknown>> | null | undefined
  rows?: unknown
}

type SizingPath = 'native' | 'measured' | 'off'

export function supportsFieldSizing(element: Element) {
  const css = (ownerWindow(element) as Window & typeof globalThis).CSS
  return typeof css?.supports === 'function' && css.supports('field-sizing', 'content')
}

const COPIED_PROPERTIES = [
  ...TEXT_STYLE_PROPERTIES,
  'boxSizing',
  'width',
  'paddingLeft',
  'paddingRight',
  'borderLeftWidth',
  'borderRightWidth',
  'borderLeftStyle',
  'borderRightStyle',
  'scrollbarGutter',
  'scrollbarWidth',
] as const

const FORCED_STYLE = {
  height: '0',
  minHeight: '0',
  maxHeight: 'none',
  paddingTop: '0',
  paddingBottom: '0',
  borderTopWidth: '0',
  borderBottomWidth: '0',
  overflow: 'hidden',
  visibility: 'hidden',
  position: 'absolute',
  top: '0',
  left: '0',
  pointerEvents: 'none',
}

const copies = new WeakMap<Node, HTMLTextAreaElement>()

function getCopy(element: HTMLTextAreaElement) {
  const root = element.getRootNode()
  let copy = copies.get(root)
  if (!copy) {
    copy = ownerDocument(element).createElement('textarea')
    copy.setAttribute('aria-hidden', 'true')
    copy.setAttribute('tabindex', '-1')
    copy.readOnly = true
    copies.set(root, copy)
  }
  return {
    copy,
    container: root.nodeType === 11 ? (root as ShadowRoot) : ownerDocument(element).body,
  }
}

function hasBox(element: Element) {
  return element.getClientRects().length > 0
}

function kebab(property: string) {
  return property.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`)
}

/**
 * Sizes a `textarea` to its text between `minRows` and `maxRows`: with `field-sizing: content`
 * where the browser has it and the width does not follow the content, otherwise by measuring a
 * hidden copy (one per document or shadow root).
 */
export class TextareaAutosizeController {
  readonly actions: TextareaAutosizeActions = {
    updateHeight: () => this.updateHeight(),
  }

  #element: HTMLTextAreaElement | null = null

  #path: SizingPath | null = null

  #abort: AbortController | null = null

  #observer: ResizeObserver | null = null

  #width = -1

  #height = 0

  #suffix = ''

  readonly #styles = new Map<string, { value: string; priority: string; written: string }>()

  readonly #frame = new Frame()

  #tree?: Node
  #form?: HTMLFormElement | null
  #formAbort?: AbortController

  readonly #reset = new Timeout()

  constructor(private readonly getParams: () => TextareaAutosizeControllerParams) {}

  setElement(element: Element | null) {
    if (element === this.#element) {
      return
    }
    this.#unbind()
    this.#element = null
    this.#path = null
    this.#width = -1
    this.#height = 0
    if (!element) {
      return
    }
    if (element.tagName !== 'TEXTAREA') {
      warn(
        `TextareaAutosize rendered a <${element.tagName.toLowerCase()}> element. ` +
          'Only a textarea grows with its text, so it is not sized. ' +
          'Render a textarea (the default), or use Input for a single-line field.',
      )
      return
    }
    const textarea = element as HTMLTextAreaElement
    this.#element = textarea
    this.#abort = new AbortController()
    const { signal } = this.#abort
    textarea.addEventListener('input', this.#measure, { signal })
    ownerDocument(textarea).fonts?.addEventListener?.('loadingdone', this.#measure, { signal })
    const ResizeObserverConstructor = ownerWindow(textarea).ResizeObserver
    if (ResizeObserverConstructor) {
      this.#observer = new ResizeObserverConstructor((entries) => {
        const entry = entries[entries.length - 1]
        if (entry) {
          this.#onResize(entry)
        }
      })
      this.#observer.observe(textarea, { box: 'border-box' })
    }
    this.#listen(textarea)
  }

  #listen(textarea: HTMLTextAreaElement) {
    const tree = textarea.getRootNode()
    const { form } = textarea
    if (tree === this.#tree && form === this.#form) return
    this.#tree = tree
    this.#form = form
    this.#formAbort?.abort()
    this.#formAbort = new AbortController()
    const options = { signal: this.#formAbort.signal, capture: true }
    // The form can change without a render, or move with the textarea into another tree.
    // Read after the native reset, coalescing both listeners.
    const resize = (event: Event) => {
      if (getTarget(event) === textarea.form) this.#reset.start(0, this.#measure)
    }
    tree.addEventListener('reset', resize, options)
    form?.addEventListener('reset', resize, options)
  }

  sync() {
    this.#check()
    if (!this.#element) {
      return
    }
    this.#listen(this.#element)
    this.updateHeight()
  }

  // The sizing of the browser does not see text that another part draws after the value.
  setSuffix(text: string) {
    if (text === this.#suffix) {
      return
    }
    this.#suffix = text
    this.updateHeight()
  }

  dispose() {
    this.setElement(null)
  }

  #unbind() {
    this.#abort?.abort()
    this.#abort = null
    this.#formAbort?.abort()
    this.#formAbort = this.#tree = this.#form = undefined
    this.#reset.clear()
    this.#observer?.disconnect()
    this.#observer = null
    this.#frame.cancel()
    for (const property of this.#styles.keys()) this.#write(property, null)
  }

  #rows() {
    const { minRows, maxRows } = this.getParams()
    return normalizeTextareaAutosizeRows(minRows, maxRows)
  }

  #check() {
    if (process.env.NODE_ENV === 'production') {
      return
    }
    const params = this.getParams()
    const rows = this.#rows()
    if (params.rows != null) {
      warn(
        'TextareaAutosize ignores the rows attribute. ' +
          'It sets rows from minRows and the initial text, so yours has no effect. ' +
          'Use minRows instead.',
      )
    }
    if (rows.minRowsInvalid) {
      warn(
        `TextareaAutosize minRows must be an integer of at least 1, but received ${params.minRows}. ` +
          `The textarea uses ${rows.minRows} rows instead. Pass a whole number of 1 or more.`,
      )
    }
    if (rows.maxRowsRaised) {
      warn(
        `TextareaAutosize maxRows (${params.maxRows}) is less than minRows (${rows.minRows}). ` +
          'Both cannot hold, so maxRows is raised to minRows. Pass a maxRows of at least minRows.',
      )
    }
    for (const key of getTextareaAutosizeOwnedStyle(params.style, rows)) {
      const property = kebab(key)
      warn(
        `TextareaAutosize sets ${property} itself, so the ${property} in style is overwritten. ` +
          'Use minRows and maxRows for the bounds, or leave them at their defaults to use your own CSS.',
      )
    }
  }

  updateHeight() {
    const element = this.#element
    if (!element || !hasBox(element)) {
      return
    }
    this.#path ??= this.#probe(element)
    if (this.#path === 'off') return
    const computed = ownerWindow(element).getComputedStyle(element)
    const native = this.#path === 'native' && this.#suffix === ''
    this.#write('field-sizing', native ? 'content' : '')
    const extra = getTextareaAutosizeExtra(computed)
    const rowHeight = native ? null : this.#measureCopy(element, computed, extra)
    if (native) this.#write('height', '')
    const { minHeight, maxHeight } = getTextareaAutosizeBounds({
      ...this.#rows(),
      extra,
      rowHeight,
    })
    this.#write('min-height', minHeight)
    this.#write('max-height', maxHeight)
  }

  #probe(element: HTMLTextAreaElement): SizingPath {
    const mode = ownerWindow(element).getComputedStyle(element).writingMode
    if (mode && mode !== 'horizontal-tb') {
      warn(
        `TextareaAutosize only sizes a textarea in a horizontal writing mode, and this one is ${mode}. ` +
          'It is left at its own size. Use field-sizing: content in CSS for vertical text.',
      )
      return 'off'
    }
    if (!supportsFieldSizing(element)) {
      return 'measured'
    }
    const before = element.offsetWidth
    this.#write('field-sizing', 'content')
    if (element.offsetWidth === before) {
      return 'native'
    }
    return 'measured'
  }

  #onResize(entry: ResizeObserverEntry) {
    const element = this.#element
    if (entry.target !== element || !element) return
    const box = entry.borderBoxSize?.[0]
    const vertical =
      this.#path === 'off' ||
      (!this.#path &&
        ownerWindow(element).getComputedStyle(element).writingMode !== 'horizontal-tb')
    const width = box ? (vertical ? box.blockSize : box.inlineSize) : element.offsetWidth
    const height = box ? (vertical ? box.inlineSize : box.blockSize) : element.offsetHeight
    if (width === 0 && height === 0) {
      this.#width = 0
      return
    }
    const widthChanged = width !== this.#width
    this.#width = width
    if (this.#path === 'native' || widthChanged) {
      this.#frame.request(this.actions.updateHeight)
    }
    if (height > 0 && height !== this.#height) {
      this.#height = height
      this.getParams().onHeightChange?.(height)
    }
  }

  #write(property: string, value: string | null) {
    const style = this.#element!.style
    let owned = this.#styles.get(property)
    if (value === null && !owned) return
    const current = style.getPropertyValue(property)
    const priority = style.getPropertyPriority(property)
    // An author edit while sizing was active becomes the new value to restore.
    if (owned && (current !== owned.written || priority)) {
      this.#styles.delete(property)
      owned = undefined
    }
    if (value === null) {
      if (owned) {
        this.#styles.delete(property)
        style.setProperty(property, owned.value, owned.priority)
      }
    } else if (current !== value) {
      style.setProperty(property, value)
      const written = style.getPropertyValue(property)
      if (owned) owned.written = written
      else this.#styles.set(property, { value: current, priority, written })
    }
  }

  #measure = () => {
    if (this.#path !== 'native' || this.#suffix) this.updateHeight()
  }

  #measureCopy(element: HTMLTextAreaElement, computed: CSSStyleDeclaration, extra: number) {
    const { copy, container } = getCopy(element)
    copyStyle(computed, copy, COPIED_PROPERTIES)
    Object.assign(copy.style, FORCED_STYLE)
    const wrap = element.getAttribute('wrap')
    if (wrap === null) {
      copy.removeAttribute('wrap')
    } else {
      copy.setAttribute('wrap', wrap)
    }
    container.append(copy)
    copy.value = getTextareaAutosizeMeasureText(element.value + this.#suffix, element.placeholder)
    const contentHeight = copy.scrollHeight
    // scrollHeight rounds to integer pixels. Only probe a row for an unresolved line height.
    let rowHeight = parseFloat(computed.lineHeight)
    if (!Number.isFinite(rowHeight)) {
      copy.value = 'x'
      rowHeight = copy.scrollHeight
    }
    copy.remove()
    copy.value = ''
    this.#write('height', `${contentHeight + extra}px`)
    return rowHeight
  }
}

// ---------------------------------------------------------------------------------------------
// The primitive
// ---------------------------------------------------------------------------------------------
/** What `value` and `defaultValue` take: a native textarea's `value`. */
type TextareaValue = string | number | readonly string[]

const textareaAutosizeOptions = /* @__PURE__ */ defineOptions({
  id: /* @__PURE__ */ opt.id({ doc: 'The id of the textarea element.' }),
  value: /* @__PURE__ */ opt.value<TextareaValue, typeof REASONS.none>({
    controlled: true,
    reasons: [REASONS.none],
    doc: 'The value of the textarea. Use when controlled.',
  }),
  disabled: /* @__PURE__ */ opt.boolean({
    default: false,
    doc: 'Whether the component should ignore user interaction.',
  }),
  name: /* @__PURE__ */ opt.string({ doc: 'Identifies the field when a form is submitted.' }),
  minRows: /* @__PURE__ */ opt.number({
    default: 1,
    doc: 'The smallest height, in rows.',
  }),
  maxRows: /* @__PURE__ */ opt.number({
    default: Infinity,
    doc: 'The largest height, in rows. Past it the textarea scrolls.',
  }),
  onHeightChange: /* @__PURE__ */ opt.callback<(height: number) => void>({
    doc: 'Callback fired with the border-box height in CSS pixels after mount and after each change.',
  }),
  actionsRef: /* @__PURE__ */ opt.value<{ current: TextareaAutosizeActions | null } | undefined>({
    doc: 'A ref to imperative actions: `updateHeight()` sizes the textarea again.',
  }),
  /** The author's `rows`, which is ignored with a warning. */
  rows: /* @__PURE__ */ opt.value<unknown>({ internal: true }),
  /** The author's style object, checked for the properties the sizing owns. */
  authorStyle: /* @__PURE__ */ opt.value<Readonly<Record<string, unknown>> | undefined>({
    internal: true,
  }),
})

type TextareaFlags = ResolvedOptions<typeof textareaAutosizeOptions> & {
  readonly defaultValue?: TextareaValue
}

const textOf = (value: TextareaValue | undefined) => (value == null ? undefined : String(value))
const controllers = new WeakMap<object, TextareaAutosizeController>()

/**
 * TextareaAutosize as a primitive (01 · The primitive): a native `<textarea>` that is its Field's
 * control, as Input is, sized by `TextareaAutosizeController` after every commit. Its `rows` is
 * the count of the first text's lines between `minRows` and `maxRows`.
 */
export const textareaAutosizePrimitive = /* @__PURE__ */ definePrimitive({
  name: 'textarea-autosize',
  options: textareaAutosizeOptions,
  uses: [
    /* @__PURE__ */ fieldControl({
      nativeValue: 'value',
      ariaLabelWins: false,
      value: (_: unknown, options: TextareaFlags) => textOf(options.value),
    }),
  ],
  state: (options) => {
    const flags = options as TextareaFlags
    const rows = normalizeTextareaAutosizeRows(flags.minRows ?? 1, flags.maxRows ?? Infinity)
    return {
      initialRows: getTextareaAutosizeInitialRows(
        String(flags.value ?? flags.defaultValue ?? ''),
        rows.minRows,
        rows.maxRows,
      ),
    }
  },
  api: (context) => {
    const options = context.options as TextareaFlags
    let controller = controllers.get(context.instance)
    if (!controller) {
      controller = new TextareaAutosizeController(() => ({
        minRows: options.minRows,
        maxRows: options.maxRows,
        onHeightChange: options.onHeightChange,
        style: options.authorStyle,
        rows: options.rows,
      }))
      controllers.set(context.instance, controller)
    }
    return { controller, instance: context.instance }
  },
  slots: (slot) => ({
    root: slot({
      attrs: {
        rows: (state) => String(state.initialRows),
        value: (_, options: TextareaFlags) => textOf(options.value ?? options.defaultValue),
        name: (state, options) => state.field.name ?? options.name,
        disabled: (state, options) => (options.disabled || state.field.disabled ? '' : undefined),
        'data-disabled': (state, options) =>
          options.disabled || state.field.disabled ? '' : undefined,
      },
      bind: (el, part) => {
        const { controller } = part.api as unknown as { controller: TextareaAutosizeController }
        const options = part.options as TextareaFlags
        controller.setElement(el)
        controller.sync()
        const actionsRef = options.actionsRef
        if (actionsRef) actionsRef.current = controller.actions
        const stopProps = part.watchProps?.(() => controller.sync())
        // The bounds are options, which a renderer writes after the part's own commit.
        let bounds = `${options.minRows}:${options.maxRows}`
        const instance = (part.api as unknown as { instance: AnyInstance }).instance
        const stop = instance.watch((tracker) => {
          const { minRows, maxRows } = instance.view(tracker).options as TextareaFlags
          const next = `${minRows}:${maxRows}`
          if (next === bounds) return
          bounds = next
          controller.sync()
        })
        return () => {
          stop()
          stopProps?.()
          if (actionsRef && actionsRef.current === controller.actions) actionsRef.current = null
          controller.dispose()
        }
      },
      state: (state, options) => ({ disabled: options.disabled || state.field.disabled }),
    }),
  }),
})

/** The element each part renders as (`scripts/ui/gen-parts.ts`). */
export const textareaAutosizeTags = { root: 'textarea' } as const

/** The values the server HTML state space renders (`scripts/ui/ssr-html/ssr-html-derive.ts`). */
export const textareaAutosizeSamples = {
  value: ['', 'One\nTwo\nThree'],
  defaultValue: [undefined, 'One\nTwo'],
  maxRows: [undefined, 2],
}

export const textareaAutosizeTree: PartTree = {
  component: 'TextareaAutosize',
  root: {
    part: 'TextareaAutosize',
    options: true,
    props: { 'aria-label': 'Notes' },
    handlers: { onChange: true },
  },
}
