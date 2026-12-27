<script lang="ts">
  import { Part, usePart } from '@hamur/ui-svelte/primitive'
  import { hold } from '../../../../ui-examples/app/own/hold'

  const props: { disabled?: boolean; onConfirm?: () => void } = $props()
  const id = $props.id()
  usePart(hold, null, () => props, id)
  const root = usePart(hold, 'root', () => ({ children: label }))
  const progress = usePart(hold, 'progress', () => ({}))
</script>

{#snippet label()}
  Delete
  <Part part={progress} tag="span" />
{/snippet}

<Part part={root} tag="button" />
