// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { FormResetListener, WeekFormReset } from '../src'
import { getOwnerForm } from '../src/form-controls'
import {
  DynamicFormReset,
  FormReset,
  RootFormReset,
  flushFormReset,
  formOwner,
} from '../src/form-reset'

function createForm() {
  const form = document.createElement('form')
  const input = document.createElement('input')
  form.append(input)
  document.body.append(form)
  return { form, input }
}

const preventDefault = (event: Event) => event.preventDefault()

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  document.removeEventListener('reset', preventDefault)
  document.body.replaceChildren()
})

describe('RootFormReset', () => {
  it.each([
    { target: 'root', id: '' },
    { target: 'root', id: 'missing' },
    { target: 'input', id: '' },
    { target: 'input', id: 'missing' },
  ])('respects the $target with form="$id" and no owner', ({ target, id }) => {
    const { form, input } = createForm()
    const root = target === 'root' ? input : form.appendChild(document.createElement('div'))
    const separate = root === input ? undefined : input
    const onReset = vi.fn()
    const watcher = new RootFormReset(onReset)
    watcher.bind(root, undefined, separate)
    input.setAttribute('form', id)
    input.value = 'typed'
    expect(input.form).toBeNull()
    expect(formOwner(root, undefined, separate)).toBeNull()
    expect(getOwnerForm(input)).toBeNull()
    form.reset()
    expect(flushFormReset(root)).toBe(false)
    vi.advanceTimersByTime(0)
    expect(input.value).toBe('typed')
    expect(onReset).not.toHaveBeenCalled()

    input.removeAttribute('form')
    expect(getOwnerForm(input)).toBe(form)
    form.reset()
    vi.advanceTimersByTime(0)
    expect(onReset).toHaveBeenCalledTimes(1)
    watcher.dispose()
  })

  it('keeps ancestor lookup for plain roots and custom parts without form association', () => {
    const { form } = createForm()
    const root = form.appendChild(document.createElement('div'))
    const part = form.appendChild(document.createElement('test-part'))
    Object.defineProperty(part, 'form', { get: () => null })
    expect(formOwner(root)).toBe(form)
    expect(formOwner(part)).toBe(form)
  })
})

describe('FormReset', () => {
  function createWatcher(onReset: (event: Event) => void) {
    const watcher = new FormReset(onReset)
    onTestFinished(() => watcher.dispose())
    return watcher
  }

  it('calls back with the event one task after the reset, when the form has its defaults', () => {
    const { form, input } = createForm()
    input.value = 'typed'
    const onReset = vi.fn((_event: Event) => input.value)
    createWatcher(onReset).sync(input)
    form.reset()
    expect(onReset).not.toHaveBeenCalled()
    vi.advanceTimersByTime(0)
    expect(onReset).toHaveBeenCalledTimes(1)
    expect(onReset.mock.calls[0][0].type).toBe('reset')
    expect(onReset).toHaveReturnedWith('')
  })

  it('commits only the notified control immediately and never repeats its callback', () => {
    const { form, input } = createForm()
    const other = document.createElement('input')
    form.append(other)
    const first = vi.fn()
    const second = vi.fn()
    createWatcher(first).sync(input)
    createWatcher(second).sync(other)
    form.reset()
    expect(first).not.toHaveBeenCalled()
    expect(flushFormReset(input)).toBe(true)
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).not.toHaveBeenCalled()
    expect(flushFormReset(input)).toBe(false)
    vi.advanceTimersByTime(0)
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledTimes(1)
    expect(flushFormReset(other)).toBe(false)
  })

  it('does not call back when an ancestor cancels the reset', () => {
    const { form, input } = createForm()
    const onReset = vi.fn()
    createWatcher(onReset).sync(input)
    document.addEventListener('reset', preventDefault)
    form.reset()
    vi.advanceTimersByTime(0)
    expect(onReset).not.toHaveBeenCalled()

    document.removeEventListener('reset', preventDefault)
    form.reset()
    vi.advanceTimersByTime(0)
    expect(onReset).toHaveBeenCalledTimes(1)
  })

  it('keeps an earlier reset when an ancestor cancels a second reset in the same task', () => {
    const { form, input } = createForm()
    const onReset = vi.fn()
    createWatcher(onReset).sync(input)
    form.reset()
    document.addEventListener('reset', preventDefault)
    form.reset()
    vi.advanceTimersByTime(0)
    expect(onReset).toHaveBeenCalledTimes(1)
    expect(onReset.mock.calls[0][0].defaultPrevented).toBe(false)
  })

  it('ignores a reset event that bubbles from inside the form', () => {
    const { form, input } = createForm()
    const onReset = vi.fn()
    createWatcher(onReset).watch(form)
    input.dispatchEvent(new Event('reset', { bubbles: true, cancelable: true }))
    vi.advanceTimersByTime(0)
    expect(onReset).not.toHaveBeenCalled()
  })

  it('uses the input owner until an explicit root owner takes over and releases it on unbind', () => {
    const { form, input } = createForm()
    const other = createForm().form
    other.id = 'other'
    const root = document.createElement('div')
    document.body.append(root)
    const onReset = vi.fn()
    const watcher = new RootFormReset(onReset)
    watcher.bind(root, undefined, input)
    form.reset()
    vi.advanceTimersByTime(0)
    expect(onReset).toHaveBeenCalledTimes(1)

    watcher.bind(root, 'other', input)
    form.reset()
    vi.advanceTimersByTime(0)
    expect(onReset).toHaveBeenCalledTimes(1)
    other.reset()
    expect(watcher.waiting).toBe(true)
    watcher.bind(null)
    expect(flushFormReset(root)).toBe(false)
    other.reset()
    vi.advanceTimersByTime(0)
    expect(onReset).toHaveBeenCalledTimes(1)
  })

  it('keeps an explicit empty root form separate from the input and ancestor form', () => {
    const { form, input } = createForm()
    const root = form.appendChild(document.createElement('div'))
    const onReset = vi.fn()
    const watcher = new RootFormReset(onReset)
    watcher.bind(root, '', input)
    form.reset()
    vi.advanceTimersByTime(0)
    expect(onReset).not.toHaveBeenCalled()

    watcher.bind(root, undefined, input)
    form.reset()
    vi.advanceTimersByTime(0)
    expect(onReset).toHaveBeenCalledTimes(1)
    watcher.dispose()
  })

  it('resets with the explicit owner when a fieldset root belongs to the ancestor', () => {
    const { form } = createForm()
    const root = form.appendChild(document.createElement('fieldset'))
    const other = createForm().form
    other.id = 'other'
    const onReset = vi.fn()
    const watcher = new RootFormReset(onReset)
    watcher.bind(root, other.id)
    expect(root.form).toBe(form)
    form.reset()
    vi.advanceTimersByTime(0)
    expect(onReset).not.toHaveBeenCalled()

    other.reset()
    vi.advanceTimersByTime(0)
    expect(onReset).toHaveBeenCalledTimes(1)
    watcher.dispose()
  })

  it('rechecks the live owner before committing an accepted reset in the same task', () => {
    const { form, input } = createForm()
    const other = createForm().form
    other.id = 'other'
    const onReset = vi.fn()
    const watcher = new DynamicFormReset(onReset)
    watcher.follow(input, () => input.form)
    form.reset()
    input.setAttribute('form', other.id)
    other.addEventListener('reset', preventDefault, { once: true })
    other.reset()
    vi.advanceTimersByTime(0)
    expect(onReset).not.toHaveBeenCalled()

    other.reset()
    other.addEventListener('reset', preventDefault, { once: true })
    other.reset()
    vi.advanceTimersByTime(0)
    expect(onReset).toHaveBeenCalledTimes(1)
    expect(onReset.mock.calls[0][0].target).toBe(other)
    watcher.dispose()
  })

  it.each(['move', 'attribute'])('tracks owner changes without rebinding (%s)', (how) => {
    const { form, input } = createForm()
    const other = createForm().form
    other.id = 'other'
    const onReset = vi.fn()
    const watcher = createWatcher(onReset)
    watcher.sync(input)
    form.reset()
    expect(watcher.waiting).toBe(true)

    if (how === 'move') other.append(input)
    else input.setAttribute('form', other.id)
    expect(input.form).toBe(other)
    vi.advanceTimersByTime(0)
    expect(onReset).not.toHaveBeenCalled()

    form.reset()
    other.addEventListener('reset', preventDefault, { once: true })
    other.reset()
    vi.advanceTimersByTime(0)
    expect(onReset).not.toHaveBeenCalled()

    other.reset()
    vi.advanceTimersByTime(0)
    expect(onReset).toHaveBeenCalledTimes(1)
    expect(onReset.mock.calls[0][0].target).toBe(other)
    watcher.dispose()
  })

  it('keeps the new owner’s pending reset across a render', () => {
    const { input } = createForm()
    const other = createForm().form
    other.id = 'other'
    const onReset = vi.fn()
    const watcher = createWatcher(onReset)
    watcher.sync(input)
    input.setAttribute('form', other.id)
    other.reset()
    expect(watcher.waiting).toBe(true)
    watcher.sync(input)
    vi.advanceTimersByTime(0)
    expect(onReset).toHaveBeenCalledTimes(1)
    expect(onReset.mock.calls[0][0].target).toBe(other)
  })

  it('keeps a single reset callback when the form itself changes trees', () => {
    const { form, input } = createForm()
    const host = document.body.appendChild(document.createElement('div'))
    const shadow = host.attachShadow({ mode: 'open' })
    const onReset = vi.fn()
    const watcher = createWatcher(onReset)
    watcher.sync(input)
    form.reset()
    vi.advanceTimersByTime(0)
    expect(onReset).toHaveBeenCalledTimes(1)

    shadow.append(form)
    expect(input.form).toBe(form)
    form.reset()
    watcher.sync(input)
    vi.advanceTimersByTime(0)
    expect(onReset).toHaveBeenCalledTimes(2)

    watcher.dispose()
    form.reset()
    expect(watcher.waiting).toBe(false)
  })

  it('follows a control between forms in the same shadow root', () => {
    const host = document.body.appendChild(document.createElement('div'))
    const shadow = host.attachShadow({ mode: 'open' })
    const { form, input } = createForm()
    const other = createForm().form
    shadow.append(form, other)
    const onReset = vi.fn()
    const watcher = createWatcher(onReset)
    watcher.sync(input)
    other.append(input)
    form.reset()
    vi.advanceTimersByTime(0)
    expect(onReset).not.toHaveBeenCalled()
    other.reset()
    vi.advanceTimersByTime(0)
    expect(onReset).toHaveBeenCalledTimes(1)
    watcher.dispose()
  })

  it('moves to another form and drops the reset that waits', () => {
    const first = createForm()
    const second = createForm()
    const onReset = vi.fn()
    const watcher = createWatcher(onReset)
    watcher.sync(first.input)
    first.form.reset()
    watcher.sync(second.input)
    expect(flushFormReset(first.input)).toBe(false)
    vi.advanceTimersByTime(0)
    first.form.reset()
    vi.advanceTimersByTime(0)
    expect(onReset).not.toHaveBeenCalled()
    second.form.reset()
    vi.advanceTimersByTime(0)
    expect(onReset).toHaveBeenCalledTimes(1)
  })

  it('keeps the reset that waits when it is synced to the same form', () => {
    const { form, input } = createForm()
    const onReset = vi.fn()
    const watcher = createWatcher(onReset)
    watcher.sync(input)
    form.reset()
    watcher.sync(input)
    vi.advanceTimersByTime(0)
    expect(onReset).toHaveBeenCalledTimes(1)
  })

  it('drops the reset that waits on dispose, and can watch again', () => {
    const { form, input } = createForm()
    const onReset = vi.fn()
    const watcher = createWatcher(onReset)
    watcher.sync(input)
    form.reset()
    watcher.dispose()
    expect(flushFormReset(input)).toBe(false)
    vi.advanceTimersByTime(0)
    expect(onReset).not.toHaveBeenCalled()
    watcher.sync(input)
    form.reset()
    vi.advanceTimersByTime(0)
    expect(onReset).toHaveBeenCalledTimes(1)
  })

  it.each([
    { name: 'FormResetListener', Listener: FormResetListener },
    { name: 'WeekFormReset', Listener: WeekFormReset },
  ])('is exported as $name', ({ Listener }) => {
    expect(Listener).toBe(FormReset)
  })
})
