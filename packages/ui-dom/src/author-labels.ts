import type { LabelableLike } from './primitive/fieldControl'
import { AUTHOR_LABELS, SERVER } from './server-base'

const authored = new WeakMap<Element, Map<string, string | null>>()

/**
 * A part's own `aria-label` and `aria-labelledby` as the author wrote them on its element: a value
 * the part wrote itself (a slide's "1 of 5") is not read back as its author's name.
 */
export function readAuthorLabels(host: Element, written?: ReadonlyMap<string, string>) {
  let own = authored.get(host)
  const first = !own
  if (!own) authored.set(host, (own = new Map()))
  const out: Record<string, string | undefined> = {}
  for (const name of AUTHOR_LABELS) {
    const value = host.getAttribute(name)
    if (first || written?.get(name) !== value) own.set(name, value)
    out[name] = own.get(name) ?? undefined
  }
  return out
}

export function watchLabelAttributes(
  element: Element,
  refresh: () => void,
  attributeFilter: string[] = [...AUTHOR_LABELS],
) {
  const observer = new MutationObserver(refresh)
  observer.observe(element, { attributeFilter })
  return () => observer.disconnect()
}

export function controlLabelHooks(
  writtenOf: (target: Element) => Map<string, string> | undefined,
  keyOf: (element: Element) => string,
  registerOf: (element: Element) => LabelableLike['registerControlId'],
) {
  return {
    options: (host: HTMLElement) => ({
      labelledBy: host.firstElementChild?.getAttribute('aria-labelledby'),
    }),
    attrs(attrs: Record<string, string | undefined>, _: unknown, target: Element) {
      const written = writtenOf(target)
      const id = target.id.trim()
      if (!id) written?.delete('id')
      const { labelledBy } = readControlLabels(target, written)
      return {
        ...attrs,
        // The root keeps its id. The Field's native label must point to the button instead.
        id: id || keyOf(target),
        // Preserve authored blanks on the server so the upgraded control follows its Label.
        'aria-labelledby': SERVER || labelledBy?.trim() ? labelledBy : attrs['aria-labelledby'],
      }
    },
    bind(element: Element, _: unknown, { refresh }: { refresh(): void }) {
      // Binding may have replaced a blank reference before the observer started.
      refresh()
      const stop = watchLabelAttributes(element, refresh, ['id', 'aria-labelledby'])
      const register = registerOf(element)
      const source = Symbol()
      register?.(source, element.id)
      return () => {
        stop()
        register?.(source, undefined)
      }
    },
  }
}

/** A control writes its computed label reference back to the same attribute the author can edit. */
export function readControlLabels(host: Element, written: Map<string, string> | undefined) {
  const labels = readAuthorLabels(host, written)
  const key = 'aria-labelledby'
  if (written?.has(key)) {
    // A blank can replace a generated id without changing the next computed fallback.
    const current = host.getAttribute(key)
    if (current === null) written.delete(key)
    else written.set(key, current)
  }
  return { named: labels['aria-label'], labelledBy: labels[key] }
}

/** A group renders its Field label on the same host as the author's editable reference. */
export function groupLabelRef<Instance, Part extends { refresh(): void }>(
  writtenOf: (host: Element) => Map<string, string> | undefined,
  bind: ((host: HTMLElement, instance: Instance, part: Part) => (() => void) | void) | undefined,
) {
  const name = 'aria-labelledby'
  return {
    bind(host: HTMLElement, instance: Instance, part: Part) {
      const stop = bind?.(host, instance, part)
      const unwatch = watchLabelAttributes(host, part.refresh)
      return () => {
        unwatch()
        stop?.()
      }
    },
    liveProps: (host: Element, _: unknown, written: Map<string, string>) =>
      host.getAttribute(name) !== written.get(name),
    attrs(attrs: Record<string, string | undefined>, _: unknown, host: Element) {
      const current = host.getAttribute(name)
      const written = writtenOf(host)
      if (current === written?.get(name)) return attrs
      // An edited reference belongs to the author until cleared. Stop writing it.
      written?.delete(name)
      return current?.trim() ? { ...attrs, [name]: undefined } : attrs
    },
  }
}
