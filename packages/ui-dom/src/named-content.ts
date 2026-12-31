export const isNamed = (element: Element, observe?: (label: Element) => void): boolean =>
  ['aria-label', 'title', 'alt'].some((name) => element.getAttribute(name)?.trim()) ||
  Boolean(
    element
      .getAttribute('aria-labelledby')
      ?.split(/\s+/)
      .some((id) => {
        const label = (element.getRootNode() as Document).getElementById?.(id)
        if (label) observe?.(label)
        return label?.textContent?.trim()
      }),
  ) ||
  hasNamedContent(element, observe)

export const hasNamedContent = (element: Element, observe?: (label: Element) => void): boolean =>
  Array.from(element.childNodes).some((child) =>
    child.nodeType === 1
      ? !(child as Element).matches('[hidden],[aria-hidden="true"]') &&
        isNamed(child as Element, observe)
      : child.nodeType === 3 && Boolean(child.textContent?.trim()),
  )
