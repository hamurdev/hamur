import type { PartHooks } from './primitive'

/** Let a computed accessible name replace a blank authored label on the server and client. */
export function useBlankLabelFallback(element: HTMLElement): PartHooks['wrapAttr'] {
  const clearBlankLabel = () => {
    const label = element.getAttribute('aria-label')
    if (label === null || label.trim()) return false
    element.removeAttribute('aria-label')
    return true
  }
  // Exclude a blank static label from the server's record of authored attributes.
  clearBlankLabel()
  return (read) => (name) => {
    if (name !== 'aria-label' || !clearBlankLabel()) return read(name)
    const value = read(name)
    // Angular skips an unchanged host binding even when the template just wrote a blank.
    if (value !== undefined) element.setAttribute(name, value)
    return value
  }
}
