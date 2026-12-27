import { expect, vi, onTestFinished } from 'vitest'
import { createChangeEventDetails } from '../../../../packages/ui-core/src/events'
import { changeKey } from '../../../../packages/ui-core/src/primitive/options'
import { MentionInputController } from '../../../../packages/ui-dom/src/mention-input'
import { TokenFieldController } from '../../../../packages/ui-dom/src/token-field'
import { perform, settle } from '../neutral/timing'

export function editorRequest(id: string) {
  const calls =
    id === 'token-field'
      ? vi.spyOn(TokenFieldController.prototype, 'handleFocus')
      : id === 'mention-input'
        ? vi.spyOn(MentionInputController.prototype, 'handleInput')
        : null
  if (!calls) return null
  onTestFinished(() => calls.mockRestore())
  return (value: unknown, reason: string, event: Event) => {
    const controller = calls.mock.contexts.at(-1) as any
    if (id === 'token-field') {
      controller.commit({ value, reason, event, kind: null, selection: { anchor: 1, focus: 1 } })
    } else {
      controller.element.value = value
      controller.getParams().setValue(value, createChangeEventDetails(reason as never, event))
    }
  }
}

export function additionalChanges(callbacks: Record<string, string[]>, primary: string) {
  let checking = primary
  const changes = Object.entries(callbacks).flatMap(([name, reasons]) => {
    if (!name.startsWith('Root.on') || name === 'Root.' + changeKey(primary)) return []
    const key = name[7].toLowerCase() + name.slice(8, -6)
    return [
      {
        key,
        reasons,
        veto: vi.fn((_value: unknown, details: any) => {
          if (checking === key) details.cancel()
        }),
      },
    ]
  })
  return {
    props: Object.fromEntries(changes.map(({ key, veto }) => [changeKey(key), veto])),
    async check(target: any, submitted: () => unknown) {
      if (!target) return
      for (const { key, reasons, veto } of changes) {
        checking = key
        const option = target.primitive.options[key]
        const popup = key === 'open' && (target.options.popover ?? target.api.store)
        const period = key === 'visibleMonth' ? 'Month' : key === 'visibleYear' ? 'Year' : null
        const setPage = period && target.api['setVisible' + period]
        if (!option?.controlled && !popup?.setOpen && !setPage) continue
        const current = () =>
          period
            ? target.state['page' + period]
            : (target.state[key] ?? (popup ? Boolean(target.options.open) : undefined))
        const before = current()
        const data = submitted()
        const focus = document.activeElement
        const page = () => [target.state.pageMonth, target.state.pageYear]
        const initialPage = page()
        const next =
          typeof before === 'boolean'
            ? !before
            : typeof before === 'number'
              ? before + 1
              : Array.isArray(before)
                ? ['other']
                : 'other'
        for (const reason of reasons) {
          const event = new Event('change')
          veto.mockClear()
          await perform(() => {
            if (option?.controlled) target.api['~change'](key, next, { reason, event })
            else if (setPage)
              setPage(
                period === 'Month' ? '2028-04' : '2028',
                createChangeEventDetails(reason as never, event),
              )
            else popup.setOpen(!before, createChangeEventDetails(reason as never, event))
          })
          await settle()
          expect(veto, key + ' ' + reason).toHaveBeenCalledOnce()
          expect(veto.mock.calls[0][1].reason).toBe(reason)
          expect(page(), key + ' ' + reason + ' page').toEqual(initialPage)
          expect(current(), key + ' ' + reason).toEqual(before)
          expect(submitted(), key + ' ' + reason).toEqual(data)
          expect(document.activeElement === focus, key + ' ' + reason).toBe(true)
        }
      }
    },
  }
}
