import { defineOptions, definePrimitive, opt } from '@hamur/ui-core/primitive/index'

export const tags = { root: 'button', progress: 'span' } as const
export const hold = definePrimitive({
  name: 'hold',
  options: defineOptions({
    duration: opt.number({ default: 1200 }),
    disabled: opt.boolean({ default: false }),
    confirmed: opt.boolean({ controlled: true, default: false }),
    onConfirm: opt.callback<() => void>(),
  }),
  state: () => ({ holding: false }),
  api(ctx) {
    let stop: (() => void) | undefined
    function cancel() {
      stop?.()
      stop = undefined
      ctx.set('holding', false)
    }
    ctx.onCommit(() => {
      if (ctx.options.disabled) cancel()
    })
    return {
      cancel,
      start(el: Element) {
        const { duration, disabled } = ctx.options
        if (disabled || stop || !Number.isFinite(duration) || duration <= 0) return
        if (el instanceof HTMLElement) el.style.setProperty('--hold-time', `${duration}ms`)
        const status = el.querySelector('[role=status]')
        if (status) status.textContent = ''
        ctx.change('confirmed', false, { reason: 'start' })
        ctx.set('holding', true)
        stop = ctx.timeout(() => {
          cancel()
          if (ctx.options.disabled) return
          ctx.change('confirmed', true, { reason: 'finish' })
          if (status) status.textContent = 'Confirmed'
          ctx.options.onConfirm?.()
        }, duration)
      },
    }
  },
  slots: (slot) => ({
    root: slot({
      bind(el, { api }) {
        const status = el.ownerDocument.createElement('span')
        status.setAttribute('role', 'status')
        el.append(status)
        const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') api.cancel() }
        const win = el.ownerDocument.defaultView!
        win.addEventListener('keydown', escape)
        win.addEventListener('blur', api.cancel)
        return () => {
          status.remove()
          win.removeEventListener('keydown', escape)
          win.removeEventListener('blur', api.cancel)
        }
      },
      attrs: {
        type: 'button',
        disabled: (_, o) => o.disabled ? '' : undefined,
        'aria-description': (_, o) => `Hold for ${o.duration / 1000}s with Enter or Space. Release or press Escape to cancel.`,
        'data-holding': (s) => s.holding ? '' : undefined,
        'data-confirmed': (s) => s.confirmed ? '' : undefined,
      },
      on: {
        pointerdown(e, { api, el }) {
          if (e.button !== 0 || !e.isPrimary) return
          if (e.isTrusted) el.setPointerCapture?.(e.pointerId)
          api.start(el)
        },
        pointerup: (_, { api }) => api.cancel(),
        pointercancel: (_, { api }) => api.cancel(),
        lostpointercapture: (_, { api }) => api.cancel(),
        blur: (_, { api }) => api.cancel(),
        keydown(e, { api, el }) {
          if (e.key !== ' ' && e.key !== 'Enter') return
          e.preventDefault()
          if (!e.repeat) api.start(el)
        },
        keyup(e, { api }) {
          if (e.key === ' ' || e.key === 'Enter') api.cancel()
        },
      },
    }),
    progress: slot({ attrs: { 'aria-hidden': 'true', 'data-progress': '' } }),
  }),
})
