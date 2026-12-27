<script setup lang="ts">
import { createParts } from '@hamur/ui-vue/primitive'
import { hold, tags } from './hold'

const Hold = createParts(hold, tags)
</script>

<template>
  <Hold.Root>Delete<Hold.Progress /></Hold.Root>
</template>
