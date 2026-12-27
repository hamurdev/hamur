<script lang="ts">
  import { Part, usePart, type RootProps } from '@hamur/ui-svelte/primitive'
  import { hold } from './hold'

  const props: RootProps<typeof hold> = $props()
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
