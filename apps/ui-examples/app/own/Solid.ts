import { createComponent } from 'solid-js'
import { createParts } from '@hamur/ui-solid/primitive'
import { hold, tags } from './hold'

const Hold = createParts(hold, tags)

export default function Example(props: { duration?: number; disabled?: boolean; onConfirm?: () => void } = {}) {
  return createComponent(Hold.Root, {
    ...props,
    get children() {
      return ['Delete', createComponent(Hold.Progress, {})]
    },
  })
}
