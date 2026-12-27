const label = 'aria-label'
const by = 'aria-labelledby'

function labelText(node: Node): string {
  if (node.nodeType === 3) return node.nodeValue!
  if (
    node.nodeType !== 1 ||
    (node as Element).matches('button,input,select,textarea,[role=button],[hidden],[aria-hidden=true]')
  )
    return ''
  return Array.from(node.childNodes, labelText).join(' ').trim()
}

export function namePopup(popup: HTMLElement | null, control: HTMLElement | null) {
  if (!popup || !control || popup.matches('[aria-label],[aria-labelledby]')) return
  const wrapping = control.closest('label')
  let attr: string
  let value: string | null
  const sync = () => {
    if (attr && popup.getAttribute(attr) === value) popup.removeAttribute(attr)
    if (popup.hasAttribute(label) || popup.hasAttribute(by)) return
    const text = control.getAttribute(label) || (wrapping && labelText(wrapping))
    const id = control.getAttribute(by) || (!text && !wrapping && (control as HTMLInputElement).labels?.[0]?.id)
    attr = id ? by : label
    value = id || text
    if (value) popup.setAttribute(attr, value)
  }
  sync()
  const observer = new MutationObserver(sync)
  observer.observe(control, { attributeFilter: [label, by] })
  if (wrapping) observer.observe(wrapping, { childList: true, subtree: true, characterData: true })
  return () => {
    observer.disconnect()
    if (popup.getAttribute(attr) === value) popup.removeAttribute(attr)
  }
}
