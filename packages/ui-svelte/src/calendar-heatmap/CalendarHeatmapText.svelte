<script lang="ts">
  import type { Snippet } from 'svelte'
  import { getCalendarHeatmapMonthText, getCalendarHeatmapWeekdayText } from '@hamur/ui-core'
  import { getCalendarHeatmapLevelText } from '@hamur/ui-dom/calendar-heatmap'
  import { useSelect } from '../internals/primitive.svelte'
  import { selectCalendarHeatmapModel, useCalendarHeatmapInstance } from './calendarHeatmapParts.svelte'

  let {
    children,
    month,
    weekday,
    level,
  }: {
    children?: Snippet | undefined
    month?: string | undefined
    weekday?: number | undefined
    level?: number | undefined
  } = $props()
  const model = useSelect(useCalendarHeatmapInstance(), selectCalendarHeatmapModel)
  const text = $derived(
    month !== undefined
      ? getCalendarHeatmapMonthText(model.value, month)
      : weekday !== undefined
        ? getCalendarHeatmapWeekdayText(model.value, weekday)
        : level !== undefined
          ? getCalendarHeatmapLevelText(model.value, level)
          : '',
  )
</script>

{#if children}{@render children()}{:else}{text}{/if}
