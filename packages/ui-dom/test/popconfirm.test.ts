import { describe, expect, it, vi } from 'vitest'
import * as dom from '../src/index'

vi.mock('../src/popups/popupRuntime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/popups/popupRuntime')>()
  return {
    ...actual,
    retainedRuntime: () => (context: { runtime: unknown }) => context.runtime,
  }
})

const api = dom as Record<string, any>

const evaluate = (primitive: any) => primitive.definition.slots((definition: unknown) => definition)

describe.skipIf(api.popconfirmPrimitive == null || api.popoverPrimitive == null)(
  'popconfirmPrimitive without a DOM',
  () => {
    it('has no DOM globals', () => {
      expect(typeof window).toBe('undefined')
      expect(typeof document).toBe('undefined')
    })

    it('is named popconfirm and evaluates its slots without throwing', () => {
      expect(api.popconfirmPrimitive.name).toBe('popconfirm')
      expect(() => evaluate(api.popconfirmPrimitive)).not.toThrow()
    })

    it('has the slots of Popover without backdrop, viewport and close, and cancel and confirm', () => {
      const popover = Object.keys(evaluate(api.popoverPrimitive))
      const expected = popover
        .filter((name) => !['backdrop', 'viewport', 'close'].includes(name))
        .concat(['cancel', 'confirm'])

      expect(Object.keys(evaluate(api.popconfirmPrimitive)).toSorted()).toEqual(expected.toSorted())
    })

    it('presses Cancel and Confirm', () => {
      const slots = evaluate(api.popconfirmPrimitive)

      expect(typeof slots.cancel.press).toBe('function')
      expect(typeof slots.confirm.press).toBe('function')
    })

    it('prevents native default actions on repeated Confirm presses while pending', async () => {
      let resolve!: () => void
      const confirmation = new Promise<void>((done) => {
        resolve = done
      })
      const onConfirm = vi.fn(() => confirmation)
      const setOpen = vi.fn()
      const context = {
        runtime: {
          store: { state: {}, select: () => true, subscribe: vi.fn() },
          setOpen,
        },
        options: { onConfirm },
        instance: { destroyed: false },
        set: vi.fn(),
        own: vi.fn(),
      }
      const part = {
        api: api.popconfirmPrimitive.definition.api(context),
        props: { disabled: false, nativeButton: false },
      }
      const { confirm } = evaluate(api.popconfirmPrimitive)
      const first = new Event('click', { cancelable: true })
      const repeated = new Event('click', { cancelable: true })

      confirm.press(part, first)
      expect(first.defaultPrevented).toBe(false)
      expect(context.set).toHaveBeenCalledWith('pending', true)
      confirm.press(part, repeated)
      expect(repeated.defaultPrevented).toBe(true)
      expect(onConfirm).toHaveBeenCalledTimes(1)
      expect(setOpen).not.toHaveBeenCalled()

      resolve()
      await confirmation
      expect(context.set).toHaveBeenLastCalledWith('pending', false)
      expect(setOpen).toHaveBeenCalledTimes(1)
    })

    it('has the Trigger props of Popover without openOnHover, delay and closeDelay', () => {
      const popover = Object.keys(evaluate(api.popoverPrimitive).trigger.props)
      const popconfirm = Object.keys(evaluate(api.popconfirmPrimitive).trigger.props)

      expect(popconfirm.toSorted()).toEqual(
        popover.filter((name) => !['openOnHover', 'delay', 'closeDelay'].includes(name)).toSorted(),
      )
    })

    it('has the option onConfirm and Popover options besides', () => {
      const options = Object.keys(api.popconfirmPrimitive.options)

      expect(options).toContain('onConfirm')
      expect(options).toEqual(expect.arrayContaining(Object.keys(api.popoverPrimitive.options)))
    })

    it('renders the tags of Popover without backdrop, viewport and close, and Cancel and Confirm as buttons', () => {
      expect(api.popconfirmTags).toMatchObject({ cancel: 'button', confirm: 'button' })
      for (const name of ['backdrop', 'viewport', 'close']) {
        expect(api.popconfirmTags).not.toHaveProperty(name)
      }
      expect(api.popconfirmTags.popup).toBe(api.popoverTags.popup)
      expect(api.popconfirmTags.title).toBe('h2')
      expect(api.popconfirmTags.description).toBe('p')
    })
  },
)
