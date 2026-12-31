<script lang="ts">
  import type { Snippet } from 'svelte'
  import { visuallyHidden } from '@hamur/ui-utils/visuallyHidden'
  import { RANGE_PRESENTATION_TEXT } from '@hamur/ui-core/range'
  import { styleToString } from '@hamur/ui-core/props'

  let { children }: { children?: Snippet | undefined } = $props()
</script>

{@render children?.()}<span role="presentation" style={styleToString(visuallyHidden as Record<string, unknown>)}>{RANGE_PRESENTATION_TEXT}</span>
