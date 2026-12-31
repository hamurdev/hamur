import { withoutBlankLabelRef } from '@hamur/ui-dom/blank-label-fallback'
import type { AnyInstance } from '@hamur/ui-core/primitive/index'
import { provideUnlabeledControlContext } from '../internals/internals.svelte'
import { provideInstance, useInstance } from '../internals/primitive.svelte'
import { useRadioGroup } from '../radio-group/radioGroupParts.svelte'
import { useRadioParent } from '../radio/radioParent.svelte'

type Props = Record<string | symbol, any>

const missingRoot = () =>
  new Error(
    'Base UI: SegmentGroupRootContext is missing. SegmentGroup parts must be placed within ' +
      '<SegmentGroup.Root>.',
  )

/** Callbacks are not readable from the options: the Root says whether it has a change handler. */
export const useSegmentGroupFlags = (_uid: string, authored: () => Props) => () => ({
  hasValueChangeHandler: authored().onValueChange !== undefined,
})

/** Items inherit the group's instance. Only the group registers as a Field control. */
export function useSegmentGroup(
  instance: AnyInstance,
  uid: string,
  options: () => Props,
  restProps: () => Props,
) {
  const rest = useRadioGroup(instance, uid, options, restProps)
  provideInstance(instance, 'radio-group')
  provideUnlabeledControlContext()
  return () => withoutBlankLabelRef(rest())
}

export function useSegmentGroupItem(
  instance: AnyInstance,
  uid: string,
  options: () => Props,
  restProps: () => Props,
  inputRef: () => any,
) {
  if (!useInstance('segment-group')) throw missingRoot()
  return useRadioParent(instance, uid, options, restProps, inputRef)
}
