import { createParts } from '@hamur/ui-react/primitive'
import { hold, tags } from './hold'

const Hold = createParts(hold, tags)

export default function Example(props: React.ComponentProps<typeof Hold.Root>) {
  return <Hold.Root {...props}>Delete<Hold.Progress /></Hold.Root>
}
