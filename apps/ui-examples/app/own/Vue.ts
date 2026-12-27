import { defineComponent, h } from 'vue'
import { createParts } from '@hamur/ui-vue/primitive'
import { hold, tags } from './hold'

const Hold = createParts(hold, tags)

export default defineComponent(() => () =>
  h(Hold.Root, {}, () => ['Delete', h(Hold.Progress)]),
)
