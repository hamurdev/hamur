/**
 * Values mapped to the levels of a heat scale, `0` to `levels - 1`, and the values each level
 * covers for its legend: what Calendar Heatmap and Availability Grid colour by.
 */

export const HEAT_LEVELS = 5

/** Maps a value to its level, `0` to `levels - 1`; `max` is the largest value of the scale. */
export type GetHeatLevel = (value: number, context: { max: number; levels: number }) => number

/**
 * Defaults to 5. The legend creates an entry per level, so a rounded-down count outside
 * 2 through 65535 falls back to the smallest usable scale of 2.
 */
export function getHeatLevelCount(levels: number | undefined) {
  const count = Math.floor(levels ?? HEAT_LEVELS)
  return count >= 2 && count <= 65535 ? count : 2
}

// Multiply first so exact boundaries survive the conversion in either direction.
function scale(value: number, max: number, span: number) {
  if (value === max) return span
  const product = value * span
  return Number.isFinite(product) ? product / max : (value / max) * span
}

/** The default mapping: 0 at or below 0, else linear to the largest value. */
export function getDefaultHeatLevel(value: number, max: number, levels: number) {
  if (!(value > 0) || !(max > 0)) return 0
  return Math.min(levels - 1, 1 + Math.floor(scale(value, max, levels - 1)))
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
  const raw = Math.round(getLevel(value, { max, levels }))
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
  levels = getHeatLevelCount(levels)
  const known = !getLevel && top > 0 && (integer ? Number.isSafeInteger(top) : Number.isFinite(top))
  let max = 0
  return Array.from({ length: levels }, (_, level) => {
    if (!level || !known) return { level, min: null, max: level ? null : 0 }
    const min = integer ? max + 1 : max
    if (integer) {
      // Search only the remaining integers. The upper midpoint advances even for adjacent bounds.
      let upper = top
      while (max < upper) {
        const mid = max + Math.ceil((upper - max) / 2)
        if (getDefaultHeatLevel(mid, top, levels) <= level) max = mid
        else upper = mid - 1
      }
      if (min > max) return { level, min: null, max: null, empty: true }
    } else {
      max = scale(level, levels - 1, top)
    }
    return { level, min, max }
  })
}
