import { imageComparePrimitive, imageCompareTags } from '@hamur/ui-dom/image-compare'
import { isRtl } from '../internals/field'
import { authorLabels } from '../internals/labels'
import { attributeOption } from '../internals/own-parts'
import { defineParts } from '../internals/primitive'
import { textControl } from '../internals/text'

const startValue = attributeOption('value', 'defaultValue', Number)

const parts = defineParts(imageComparePrimitive, imageCompareTags, {
  parts: {
    root: {
      options: (host) => ({ direction: isRtl(host) ? 'rtl' : 'ltr', ...startValue(host) }),
    },
    // The Handle's `aria-label` and `aria-labelledby` name its input.
    handle: { inner: 'input', options: authorLabels },
    input: textControl,
  },
})

/**
 * Two layers and a divider the user moves across them: `<hamur-image-compare>` and its parts.
 * The `<hamur-image-compare-handle>` holds its own `<input type="range">`, the slider.
 */
export const ImageCompare = {
  Root: parts.Root,
  Before: parts.Before,
  After: parts.After,
  Divider: parts.Divider,
  Handle: parts.Handle,
}
