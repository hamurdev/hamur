// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ToastLike, ToastState } from '@hamur/ui-core'
import { ToastController } from '../src/toast'

function setup() {
  const state: ToastState = {
    toasts: [],
    toastMetadata: new Map(),
    hovering: false,
    focused: false,
    timeout: 0,
    limit: 1,
    isWindowFocused: true,
    viewport: null,
    prevFocusElement: null,
  }
  const controller = new ToastController<ToastLike>({
    state,
    set(key, value) {
      state[key] = value
    },
    update(changes) {
      Object.assign(state, changes)
    },
  })
  return { state, controller }
}

describe('ToastController', () => {
  afterEach(() => vi.useRealTimers())

  it.each(['resolve', 'reject'])(
    'leaves a replacement alone when the old promise settles (%s)',
    async (mode) => {
      const { state, controller } = setup()
      const promise =
        mode === 'resolve' ? Promise.resolve('done') : Promise.reject(new Error('failed'))
      const result = controller.promiseToast(promise, {
        loading: 'loading',
        success: 'saved',
        error: 'failed',
      })
      const { id } = state.toasts[0]
      expect(state.toasts[0].type).toBe('loading')
      controller.closeToast(id)
      controller.addToast({ id, type: 'replacement' })
      if (mode === 'resolve') await expect(result).resolves.toBe('done')
      else await expect(result).rejects.toThrow('failed')
      expect(state.toasts[0].type).toBe('replacement')
    },
  )

  it('cancels the removed toast timer before its id is reused', () => {
    vi.useFakeTimers()
    const { state, controller } = setup()
    const id = controller.addToast({ timeout: 100 })
    expect(vi.getTimerCount()).toBe(1)
    controller.removeToast(id)
    controller.addToast({ id, timeout: 0 })
    vi.advanceTimersByTime(110)
    expect(state.toasts[0].transitionStatus).toBe('starting')
  })

  it('reveals the next limited toast after immediate removal', () => {
    const { state, controller } = setup()
    controller.addToast({ id: 'a' })
    controller.addToast({ id: 'b' })
    expect(state.toasts[1].limited).toBe(true)
    controller.removeToast('b')
    expect(state.toasts[0].limited).toBe(false)
  })
})
