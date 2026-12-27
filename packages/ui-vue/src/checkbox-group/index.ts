import { isReactive, onBeforeUpdate, shallowRef, watch } from 'vue'
import { checkboxGroupPrimitive, checkboxGroupTags } from '@hamur/ui-core/checkbox-group'
import type { FieldRootState } from '@hamur/ui-core'
import { CheckboxGroupFieldLink } from '@hamur/ui-dom/checkbox-group'
import { createBareParts } from '../primitive'
import { groupControl } from '../primitive-form'

export { useCheckboxGroupContext } from './context'
export type { CheckboxGroupContextValue } from './context'

export interface CheckboxGroupState extends FieldRootState {
  /** Whether the component should ignore user interaction. */
  disabled: boolean
}

const parts = createBareParts(checkboxGroupPrimitive, checkboxGroupTags, {
  ...groupControl(CheckboxGroupFieldLink),
  before(props) {
    const selection = shallowRef<string[]>()
    const sync = () => {
      const value = props.value as string[] | undefined
      const previous = selection.value
      if (!value || isReactive(value)) selection.value = value
      else if (
        !previous ||
        isReactive(previous) ||
        previous.length !== value.length ||
        value.some((name, index) => name !== previous[index])
      ) {
        selection.value = value.slice()
      }
    }
    watch(() => props.value, sync, { immediate: true, flush: 'sync' })
    onBeforeUpdate(sync)
    return () => ({ value: selection.value })
  },
})

/**
 * Provides a shared state to a series of checkboxes.
 * Renders a `<div>` element.
 */
export const CheckboxGroup = parts.Root
