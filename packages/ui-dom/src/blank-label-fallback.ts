type ReadAttribute = (name: string) => string | undefined

export function authoredLabels(
  authored?: Record<string, string>,
  labelledBy: string | null | undefined = authored?.['aria-labelledby'],
) {
  return { 'aria-label': authored?.['aria-label'], 'aria-labelledby': labelledBy ?? undefined }
}

export function labelReference(value: unknown) {
  return typeof value === 'string' && value.trim() ? value : undefined
}

/** Let a computed accessible name replace a blank authored label on the server and client. */
export function useBlankLabelFallback(element: HTMLElement) {
  const label = 'aria-label'
  const clearBlankLabel = () => {
    if (element.getAttribute(label)?.trim() !== '') return false
    element.removeAttribute(label)
    return true
  }
  // Exclude a blank static label from the server's record of authored attributes.
  clearBlankLabel()
  return (read: ReadAttribute) => (name: string) => {
    if (name !== label || !clearBlankLabel()) return read(name)
    const value = read(name)
    // Angular skips an unchanged host binding even when the template just wrote a blank.
    if (value !== undefined) element.setAttribute(name, value)
    return value
  }
}
