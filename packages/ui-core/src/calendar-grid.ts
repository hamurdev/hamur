import { addDays, MIN_DATE } from './date'
import type { DateString } from './date'

/** Day offsets from January 1 of year one, a Monday. The first row may start before it. */
export function gridWeekStart(day: number, firstDay: number) {
  return day - ((day + 8 - firstDay) % 7)
}

/** Padding cells need distinct keys even before the first selectable day. */
export function gridDate(day: number): DateString {
  return day < 0 ? `0000-12-${32 + day}` : addDays(MIN_DATE, day)
}
