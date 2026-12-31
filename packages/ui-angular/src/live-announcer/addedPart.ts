import { DestroyRef, Renderer2, inject, signal } from '@angular/core'
import { bindSlot, instanceOf, type Root } from '../internals/primitive'
import { markAdded } from '../internals/ssr'

/** A directive's live region follows its slot on the server and in the browser. */
export function injectAddedPart(root: Root, slot: string) {
  const element = markAdded(inject(Renderer2).createElement('div') as HTMLElement)
  const destroy = inject(DestroyRef)
  const props = signal({})
  const part = instanceOf(root).part(slot as never, {})
  const stop = part.watch(props, ({ attrs }) => {
    for (const [name, value] of Object.entries(attrs)) {
      if (value === undefined) element.removeAttribute(name)
      else element.setAttribute(name, value)
    }
  })
  destroy.onDestroy(stop)
  bindSlot(root, slot, () => element, props)
  destroy.onDestroy(() => element.remove())
  return element
}
