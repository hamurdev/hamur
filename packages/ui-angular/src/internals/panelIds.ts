import { computed } from '@angular/core'
import type { Signal } from '@angular/core'
import { derived, instanceOf } from './primitive'
import type { Root } from './primitive'

export interface PanelIdOwner {
  readonly isOpen: Signal<boolean>
  readonly defaultPanelId: string
}

export function panelId(owner: PanelIdOwner, root: Root) {
  const controls = derived(
    root,
    (instance, tracker) =>
      instance.part('trigger' as never, {}).evaluate({}, tracker).attrs['aria-controls'],
  )
  // While closed the trigger omits aria-controls even if the panel is still mounted.
  return computed(() => (owner.isOpen() ? controls().value : owner.defaultPanelId))
}

export function registrar(root: Root, slot: 'panel' | 'trigger' = 'panel') {
  let current: string | null | undefined
  let off: (() => void) | undefined
  return (update: (current: string | null | undefined) => string | null | undefined) => {
    off?.()
    current = update(current)
    // An empty id suppresses the generated fallback after unmount. Undefined restores it.
    const part = instanceOf(root).part(slot as never, {})
    off = current === undefined ? undefined : part.register(current ?? '')
  }
}
