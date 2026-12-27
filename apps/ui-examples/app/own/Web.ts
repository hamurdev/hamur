import { defineParts } from '@hamur/ui-web'
import { hold, tags } from './hold'

const Hold = defineParts(hold, tags)

export default function example() {
  const root = new Hold.Root()
  root.innerHTML = '<button>Delete<hamur-hold-progress></hamur-hold-progress></button>'
  return root
}
