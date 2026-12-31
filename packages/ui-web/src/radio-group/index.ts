import { RadioGroupFieldLink, radioGroupPrimitive, radioGroupTags } from '@hamur/ui-dom/radio-group'
import { defineControl } from '../internals/form'
import { radioGroupRoot } from '../internals/field'

/** Shared state for a series of radio buttons: `<hamur-radio-group>`. */
export const RadioGroup = defineControl(radioGroupPrimitive, radioGroupTags, {
  formAssociated: true,
  parts: {
    root: {
      disabledByItems: true,
      ...radioGroupRoot(RadioGroupFieldLink),
    },
  },
}).Root
