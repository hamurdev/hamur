/**
 * Values mapped to the levels of a heat scale, `0` to `levels - 1`, and the values each level
 * covers for its legend: what Calendar Heatmap and Availability Grid colour by.
 */

export const HEAT_LEVELS = 5

/** Maps a value to its level, `0` to `levels - 1`; `max` is the largest value of the scale. */
export type GetHeatLevel = (value: number, context: { max: number; levels: number }) => number

/** `levels` read as an integer of at least 2. */
export function getHeatLevelCount(levels: number | undefined) {
  const count = Math.floor(Number(levels ?? HEAT_LEVELS))
  return Number.isFinite(count) && count >= 2 ? count : 2
}

/** The default mapping: 0 at or below 0, else linear to the largest value. */
export function getDefaultHeatLevel(value: number, max: number, levels: number) {
  if (!(value > 0) || !(max > 0)) return 0
  return Math.min(levels - 1, 1 + Math.floor((value / max) * (levels - 1)))
}

/**
 * A value's level: `getLevel`'s result rounded and clamped to `0..levels - 1`, else the default
 * mapping. `clamped` tells that `getLevel` returned a level outside.
 */
export function getHeatLevel(
  value: number,
  max: number,
  levels: number,
  getLevel?: GetHeatLevel,
): { level: number; clamped: boolean } {
  if (!getLevel) return { level: getDefaultHeatLevel(value, max, levels), clamped: false }
  const raw = Math.round(Number(getLevel(value, { max, levels })))
  const level = Number.isFinite(raw) ? Math.min(levels - 1, Math.max(0, raw)) : 0
  return { level, clamped: level !== raw }
}

const numberFormatters = new Map<string, Intl.NumberFormat>()

/** A number in the locale's format, as `Intl.NumberFormat(locale)` writes it. */
export function formatHeatNumber(locale: string, value: number) {
  let formatter = numberFormatters.get(locale)
  if (!formatter) {
    try {
      formatter = new Intl.NumberFormat(locale)
    } catch {
      formatter = new Intl.NumberFormat('en-US')
    }
    numberFormatters.set(locale, formatter)
  }
  return formatter.format(value)
}

export interface HeatLegendInput {
  levels: number
  /** The largest value of the scale. */
  max: number
  /** Whether every value is an integer, so a level's bounds are too. */
  integer: boolean
  /** The application's mapping, whose bounds are not known. */
  getLevel?: GetHeatLevel | undefined
}

export interface HeatLegendLevel {
  level: number
  /** The smallest value of the level; `null` for one the mapping does not tell. */
  min: number | null
  max: number | null
  /** No value of the scale reaches the level: 5 levels for the counts 0 to 2. */
  empty?: true
}

/** The values each level covers; `null` where the mapping is the application's or `max` is 0. */
export function getHeatLegend({
  levels,
  max: top,
  integer,
  getLevel,
}: HeatLegendInput): HeatLegendLevel[] {
  const known = !getLevel && top > 0 && Number.isFinite(top)
  let next = 1
  return Array.from({ length: levels }, (_, index) => {
    if (index === 0) return { level: 0, min: null, max: 0 }
    if (!known) return { level: index, min: null, max: null }
    if (!integer) {
      return {
        level: index,
        min: ((index - 1) / (levels - 1)) * top,
        max: (index / (levels - 1)) * top,
      }
    }
    const min = next
    let max = top
    if (index < levels - 1) {
      // Find adjacent representable integers on either side of the boundary. Above the
      // safe integer range, adding or subtracting one can leave the number unchanged.
      max = 0
      next = top
      for (;;) {
        const mid = Math.floor(max + (next - max) / 2)
        if (mid <= max || mid >= next) break
        if (getDefaultHeatLevel(mid, top, levels) <= index) max = mid
        else next = mid
      }
    }
    if (min > max) return { level: index, min: null, max: null, empty: true }
    return { level: index, min, max }
  })
}
