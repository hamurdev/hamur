export const isNamed = (element: Element): boolean =>
  ['aria-label', 'title', 'alt'].some((name) => element.getAttribute(name)?.trim()) ||
  Boolean(
    element
      .getAttribute('aria-labelledby')
      ?.split(/\s+/)
      .some((id) => (element.getRootNode() as Document).getElementById?.(id)?.textContent?.trim()),
  ) ||
  hasNamedContent(element)

export const hasNamedContent = (element: Element): boolean =>
  Array.from(element.childNodes).some((child) =>
    child.nodeType === 1
      ? !(child as Element).matches('[hidden],[aria-hidden="true"]') && isNamed(child as Element)
      : child.nodeType === 3 && Boolean(child.textContent?.trim()),
  )
