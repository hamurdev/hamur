import { useState } from 'react'
import { createParts } from '@hamur/ui-react/primitive'
import { hold, tags } from './hold'

const Hold = createParts(hold, tags)

export default function Example(props: { duration?: number; disabled?: boolean; onConfirm?: () => void }) {
  const [confirmed, setConfirmed] = useState(false)
  return (
    <Hold.Root
      {...props}
      confirmed={confirmed}
      onConfirmedChange={setConfirmed}
      render={<button onPointerDown={(e) => e.currentTarget.focus()} />}
    >
      Delete
      <Hold.Progress />
    </Hold.Root>
  )
}
