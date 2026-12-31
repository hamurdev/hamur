import { readAuthorLabels } from '@hamur/ui-dom/author-labels'
import { writtenOf } from './primitive'
import type { PartHooks } from './primitive'

export { watchLabelAttributes } from '@hamur/ui-dom/author-labels'

export const authorLabels = (host: Element) => readAuthorLabels(host, writtenOf(host))

/**
 * The author's `aria-label` and `aria-labelledby` on the table, read once it is there; a name set
 * on the Root element itself, its own slot prop, stays.
 */
export function tableLabels(host: HTMLElement) {
  const table = host.firstElementChild
  if (!table) return {}
  return Object.fromEntries(
    Object.entries(authorLabels(table)).filter(([, value]) => value !== undefined),
  )
}

/**
 * A button whose name the part writes (a Toggle's "Show password") unless its author names it: the
 * author's `aria-labelledby` is the slot prop, and the author's `aria-label` and `tabindex` replace
 * the part's, as an app's props win in the five. It is a `type="button"` unless the author wrote one.
 */
export const authorNamed: PartHooks = {
  options(host) {
    const control = host.firstElementChild
    // As the author's: a part that turns absent mid-click would leave a submit button behind.
    if (control?.localName === 'button' && !control.hasAttribute('type'))
      control.setAttribute('type', 'button')
    const labelledBy = authorLabels(control ?? host)['aria-labelledby']
    return labelledBy ? { 'aria-labelledby': labelledBy } : {}
  },
  attrs(attrs, _, target) {
    const label = authorLabels(target)['aria-label']
    const tabIndex = authorTabIndex(target)
    return {
      ...attrs,
      ...(label && { 'aria-label': label }),
      ...(tabIndex !== null && { tabindex: tabIndex }),
    }
  },
}

const tabIndexes = new WeakMap<Element, string | null>()

/** The `tabindex` the author wrote on `host`, as `authorLabels` reads a label. */
function authorTabIndex(host: Element) {
  const value = host.getAttribute('tabindex')
  if (!tabIndexes.has(host) || writtenOf(host)?.get('tabindex') !== value)
    tabIndexes.set(host, value)
  return tabIndexes.get(host)!
}
