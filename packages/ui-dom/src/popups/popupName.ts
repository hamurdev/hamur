import { getAriaLabelledBy } from '@hamur/ui-core'

export function namePopup(popup: HTMLElement | null, control: HTMLElement | null) {
  if (!popup || !control) return undefined

  let release: (() => void) | undefined
  const sync = () => {
    release?.()
    if (popup.hasAttribute('aria-label') || popup.hasAttribute('aria-labelledby')) return
    const label = control.getAttribute('aria-label')
    const labelledBy =
      control.getAttribute('aria-labelledby') ||
      (!label && control.id ? getAriaLabelledBy(control, `${control.id}-label`) : undefined)
    const value = labelledBy || label
    if (!value) return
    const attr = labelledBy ? 'aria-labelledby' : 'aria-label'
    popup.setAttribute(attr, value)
    release = () => {
      if (popup.getAttribute(attr) === value) popup.removeAttribute(attr)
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
