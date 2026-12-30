import { ElementRef, booleanAttribute, inject } from '@angular/core'
import type { ImageLoadingStatus } from '@hamur/ui-core'
import { authoredLabels, useBlankLabelFallback } from '@hamur/ui-dom/blank-label-fallback'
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
  return {
    wrapAttr: useBlankLabelFallback(element),
    props: (authored) => ({ key, ...authoredLabels(authored), text: text() }),
  }
}
