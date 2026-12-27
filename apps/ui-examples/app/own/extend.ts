import { defineBehavior, withBehavior } from '@hamur/ui-core/primitive/index'
import { hold } from './hold'

const busy = defineBehavior({
  name: 'busy',
  slots: (slot) => ({
    root: slot({ attrs: { 'aria-busy': (s) => s.holding ? 'true' : 'false' } }),
  }),
})

export const busyHold = withBehavior(hold, busy)
