<script lang="ts">
  import { setContext, type Snippet } from 'svelte'
  import type { FileUploadRejection } from '@hamur/ui-core'
  import { listKey } from './fileUploadParts.svelte'

  let { entry, children }: { entry: FileUploadRejection; children: Snippet } = $props()
  setContext(listKey, () => entry)
</script>

{@render children()}
