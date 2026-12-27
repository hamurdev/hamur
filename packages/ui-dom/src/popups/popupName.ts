const label = 'aria-label'
const by = 'aria-labelledby'

export function namePopup(
  popup: HTMLElement | null,
  control: HTMLElement | null,
  read?: (label: Element) => string,
) {
  if (!popup || !control) return
  const wrapping = read && control.closest('label')
  let attr: string
  let value: string | null | undefined
  const clear = () => {
    if (value && popup.getAttribute(attr) === value) popup.removeAttribute(attr)
  }
  const sync = () => {
    clear()
    if (popup.hasAttribute(label) || popup.hasAttribute(by)) return
    const text = control.getAttribute(label)
    const input = control as HTMLInputElement
    const id = control.getAttribute(by) || (!text && !wrapping && input.labels?.[0]?.id)
    attr = id ? by : label
    value = id || text || (wrapping && read!(wrapping))
    if (value) popup.setAttribute(attr, value)
  }
  sync()
  const observer = new MutationObserver(sync)
  observer.observe(control, { attributeFilter: [label, by] })
  if (wrapping) observer.observe(wrapping, { childList: true, subtree: true, characterData: true })
  return () => {
    observer.disconnect()
    clear()
  }
}
