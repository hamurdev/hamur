import type { ComponentProps } from 'solid-js'
import { createParts } from '@hamur/ui-solid/primitive'
import { hold, tags } from './hold'

const Hold = createParts(hold, tags)

export default function Example(props: ComponentProps<typeof Hold.Root>) {
  return <Hold.Root {...props}>Delete<Hold.Progress /></Hold.Root>
}
