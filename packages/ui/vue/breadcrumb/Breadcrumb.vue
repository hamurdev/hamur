<script setup lang="ts">
import type { HTMLAttributes } from 'vue'
import type { BreadcrumbRootLabels } from '@hamur/ui-vue/breadcrumb'
import { Breadcrumb as BreadcrumbPrimitive } from '@hamur/ui-vue/breadcrumb'
import { cn } from '../../styles/utils.ts'

const props = defineProps<{
  class?: HTMLAttributes['class']
  labels?: Partial<BreadcrumbRootLabels>
}>()
</script>

<template>
  <BreadcrumbPrimitive.Root
    :labels="{ ...props.labels, root: props.labels?.root ?? 'breadcrumb' }"
    data-slot="breadcrumb"
    :class="cn(props.class)"
  >
    <slot />
  </BreadcrumbPrimitive.Root>
</template>
