import { ElementRef, inject } from '@angular/core'
import { useBlankLabelFallback } from '@hamur/ui-dom/blank-label-fallback'
import type { OutputEmitterRef, Provider } from '@angular/core'
import { segmentGroupIndicatorPrehydrationScript } from '@hamur/ui-dom/segment-group-prehydration'
import { segmentGroupItemPrimitive, segmentGroupPrimitive } from '@hamur/ui-dom/segment-group'
import { derived, injectRoot } from '../internals/primitive'
import type { PartHooks } from '../internals/primitive'
import { LABELABLE, Labelable } from '../internals/labelable'
import { usePlacedIndicator } from '../internals/prehydration'
import { injectRadioRoot } from '../radio/radioParts'
import { injectRadioGroup } from '../radio-group/radioGroupParts'

export function hasListeners(output: OutputEmitterRef<unknown>) {
  const listeners = (output as unknown as { listeners?: unknown }).listeners
  return Array.isArray(listeners) ? listeners.some(Boolean) : listeners !== null
}

/** Only the template knows whether the controlled group has a valueChange listener. */
export function injectSegmentGroupRoot(owner: {
  id(): string | undefined
  valueChange: OutputEmitterRef<unknown>
}): PartHooks {
  const group = injectRadioGroup(owner, segmentGroupPrimitive)
  return {
    ...group,
    wrapAttr: useBlankLabelFallback(inject(ElementRef).nativeElement, 'aria-labelledby'),
    options: () => ({
      ...group.options!(),
      hasValueChangeHandler: hasListeners(owner.valueChange),
    }),
  }
}

/** The group is the Field's control: an Item takes neither its control id nor its label. */
export const provideSegmentGroupItemLabelable: Provider = {
  provide: LABELABLE,
  useFactory: () => new Labelable(inject(LABELABLE, { skipSelf: true, optional: true }), false),
}

/** An Item is a Radio of the SegmentGroup: it links its group as a Radio does, and throws without one. */
export function injectSegmentGroupItem(owner: {
  value(): unknown
  disabled(): boolean
}): PartHooks {
  injectRoot(segmentGroupPrimitive)
  return injectRadioRoot(owner, segmentGroupItemPrimitive, segmentGroupPrimitive)
}

export type { SegmentGroupIndicatorState } from '@hamur/ui-dom/segment-group'

/** The server cannot measure the Item: the script places the Indicator before the client does. */
export function injectSegmentGroupIndicator(owner: {
  renderBeforeHydration(): boolean
}): PartHooks {
  const checked = derived(
    injectRoot(segmentGroupPrimitive),
    (instance, tracker) => instance.view(tracker).state['value'] != null,
  )
  return usePlacedIndicator(
    segmentGroupIndicatorPrehydrationScript,
    () => owner.renderBeforeHydration() && checked().value,
  )
}
