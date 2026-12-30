<script lang="ts">
  import type { ClassValue } from 'svelte/elements'
  import {
    Breadcrumb as BreadcrumbPrimitive,
    type BreadcrumbRootProps,
  } from '@hamur/ui-svelte/breadcrumb'
  import { cn } from '../../styles/utils.ts'

  let {
    ref = $bindable(null),
    class: className,
    labels,
    ...restProps
  }: BreadcrumbRootProps & { class?: ClassValue } = $props()
</script>

<BreadcrumbPrimitive.Root
  bind:ref
  labels={{ ...labels, root: labels?.root ?? 'breadcrumb' }}
  data-slot="breadcrumb"
  class={cn(className)}
  {...restProps}
/>
