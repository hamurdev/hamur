import { ElementRef, booleanAttribute, inject } from '@angular/core'
import type { ImageLoadingStatus } from '@hamur/ui-core'
import { newKey } from '../internals/ids'
import type { PartHooks } from '../internals/primitive'
import { useTriggerText } from '../internals/triggerText'

export const toOptionalBoolean = (value: unknown) =>
  value === undefined || value === null ? undefined : booleanAttribute(value)

export function injectAnimatedImageImage(owner: object): PartHooks {
  const { loadingStatusChange } = owner as {
    loadingStatusChange: { emit(status: ImageLoadingStatus): void }
  }
  const onLoadingStatusChange = (status: ImageLoadingStatus) => loadingStatusChange.emit(status)
  return { props: () => ({ onLoadingStatusChange }) }
}

/** A PlayControl with a name of its own, or text, is not given the generated one. */
export function injectAnimatedImagePlayControl(_owner: object): PartHooks {
  const key = newKey()
  const element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement
  const text = useTriggerText(element)
  const clearBlankLabel = () => {
    const label = element.getAttribute('aria-label')
    if (label === null || label.trim()) return false
    element.removeAttribute('aria-label')
    return true
  }
  // Exclude a blank static label from the server's record of authored attributes.
  clearBlankLabel()
  return {
    wrapAttr: (read) => (name) => {
      if (name !== 'aria-label' || !clearBlankLabel()) return read(name)
      const value = read(name)
      // Angular skips an unchanged host binding even when the template just wrote a blank.
      if (value !== undefined) element.setAttribute(name, value)
      return value
    },
    props: (authored) => ({
      key,
      'aria-label': authored?.['aria-label'],
      'aria-labelledby': authored?.['aria-labelledby'],
      text: text(),
    }),
  }
}
