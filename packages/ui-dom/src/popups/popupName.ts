import { getAriaLabelledBy } from '@hamur/ui-core'

// A reference to a wrapping label would include its embedded controls and their current values.
function labelText(node: Node): string {
  if (node.nodeType === 3) return node.textContent ?? ''
  if (node.nodeType !== 1) return ''
  const element = node as Element
  if (
    element.matches(
      'button, input, select, textarea, [role="button"], [hidden], [aria-hidden="true"]',
    )
  )
    return ''
  return Array.from(node.childNodes, labelText).join(' ').trim()
}

export function namePopup(popup: HTMLElement | null, control: HTMLElement | null) {
  if (!popup || !control) return undefined

  const wrapping = control.closest('label')
  let release: (() => void) | undefined
  const sync = () => {
    release?.()
    if (popup.hasAttribute('aria-label') || popup.hasAttribute('aria-labelledby')) return
    const label = control.getAttribute('aria-label') || (wrapping && labelText(wrapping))
    const labelledBy =
      control.getAttribute('aria-labelledby') ||
      (!label && !wrapping ? getAriaLabelledBy(control) : undefined)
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
  if (wrapping) observer.observe(wrapping, { childList: true, subtree: true, characterData: true })
  return () => {
    observer.disconnect()
    release?.()
  }
}
