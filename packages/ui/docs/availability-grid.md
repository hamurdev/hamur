# Availability Grid

Mark available times by dragging across a timetable or using the keyboard.

## Usage

Set `days`, `minTime` and `maxTime` on `AvailabilityGrid`. Render the days and rows from `AvailabilityGridGrid`, passing each cell its day and time. Use `isSlotUnavailable` for blocked times. When comparing responses, add one `AvailabilityGridLegendItem` per level. See the headless [Availability Grid](/docs/availability-grid) for the full API.

The legend defaults to five levels. The grid rounds `levels` down and uses two levels if the result is outside 2 through 65,535.

## Examples

| Example | Shows                                                         |
| ------- | ------------------------------------------------------------- |
| Default | Three mornings with two available hours and one blocked slot. |
