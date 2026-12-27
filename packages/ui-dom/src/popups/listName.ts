import { getAriaLabelledBy } from '@hamur/ui-core'

export function nameList(list: HTMLElement | null, control: HTMLElement | null) {
  if (!list || !control) return undefined

  let release: (() => void) | undefined
  const sync = () => {
    release?.()
    if (list.hasAttribute('aria-label') || list.hasAttribute('aria-labelledby')) return
    const label = control.getAttribute('aria-label')
    const labelledBy =
      control.getAttribute('aria-labelledby') ||
      (!label && control.id ? getAriaLabelledBy(control, `${control.id}-label`) : undefined)
    const value = labelledBy || label
    if (!value) return
    const attr = labelledBy ? 'aria-labelledby' : 'aria-label'
    list.setAttribute(attr, value)
    release = () => {
      if (list.getAttribute(attr) === value) list.removeAttribute(attr)
    }
  }
  sync()
  const observer = new MutationObserver(sync)
  observer.observe(control, { attributeFilter: ['aria-label', 'aria-labelledby'] })
  return () => {
    observer.disconnect()
    release?.()
  }
}
