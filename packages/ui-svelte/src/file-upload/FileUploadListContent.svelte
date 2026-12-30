<script lang="ts">
  import type { Snippet } from 'svelte'
  import type { FileUploadRejection } from '@hamur/ui-core'
  import Rejection from './Rejection.svelte'
  import { requireRoot } from '../internals/options.svelte'
  import { useSelect } from '../internals/primitive.svelte'

  let {
    children,
    rejected,
  }: { children?: Snippet<[file: File, index: number]> | undefined; rejected?: boolean } = $props()

  // svelte-ignore state_referenced_locally
  const instance = requireRoot('file-upload')
  const value = useSelect(instance, (state) => state.value as readonly File[])
  const rejections = useSelect(instance, (state) => state.rejections as FileUploadRejection[])
</script>

{#if rejected}
  {#each rejections.value as entry, index (entry)}
    <Rejection {entry}>{@render children?.(entry.file, index)}</Rejection>
  {/each}
{:else}
  {#each value.value as file, index (file)}{@render children?.(file, index)}{/each}
{/if}
