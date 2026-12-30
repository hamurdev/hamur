import { AUTHOR_LABELS } from './server-base'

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

export function watchLabelAttributes(element: Element, refresh: () => void) {
  const observer = new MutationObserver(refresh)
  observer.observe(element, { attributeFilter: [...AUTHOR_LABELS] })
  return () => observer.disconnect()
}

/** A menu writes its trigger id back to the same attribute the author can edit. */
export function readMenuLabels(host: Element, written: Map<string, string> | undefined) {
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
