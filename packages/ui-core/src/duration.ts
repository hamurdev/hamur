import { durationFormat } from './duration-format'

/**
 * A length of time as text, shared by Timer, Media Player and Duration Field: the HTML duration
 * string (`PT1H30M`) and its milliseconds, the balance of an amount over units, and the unit words
 * of a locale. Nothing here reads the clock; every `locale` is a resolved BCP 47 tag.
 */

export type DurationUnit = 'weeks' | 'days' | 'hours' | 'minutes' | 'seconds' | 'milliseconds'

/** The units a duration string can start with. */
export type DurationLargestUnit = 'days' | 'hours' | 'minutes' | 'seconds'

export type DurationUnitDisplay = 'long' | 'short' | 'narrow'

export type DurationUnits = Record<DurationUnit, number>

export const DURATION_UNITS: readonly DurationUnit[] = [
  'weeks',
  'days',
  'hours',
  'minutes',
  'seconds',
  'milliseconds',
]

export const DURATION_UNIT_MS: Readonly<DurationUnits> = {
  weeks: 604800000,
  days: 86400000,
  hours: 3600000,
  minutes: 60000,
  seconds: 1000,
  milliseconds: 1,
}

const DURATION_PATTERN =
  /^P(?=\d|T\d)(?:(\d+)D)?(?:T(?=\d)(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)(?:\.(\d{1,3}))?S)?)?$/

/** `ms` (absolute) balanced from `largestUnit` down to milliseconds; the units above it are 0. */
export function balanceDuration(
  ms: number,
  largestUnit: Exclude<DurationUnit, 'milliseconds'>,
): DurationUnits {
  const units: DurationUnits = {
    weeks: 0,
    days: 0,
    hours: 0,
    minutes: 0,
    seconds: 0,
    milliseconds: 0,
  }
  let rest = Math.abs(ms)
  for (const unit of DURATION_UNITS.slice(DURATION_UNITS.indexOf(largestUnit))) {
    const amount = unit === 'milliseconds' ? rest : Math.floor(rest / DURATION_UNIT_MS[unit])
    units[unit] = amount
    rest -= amount * DURATION_UNIT_MS[unit]
  }
  return units
}

/**
 * The milliseconds of an HTML duration string of days, hours, minutes and seconds in any balance
 * (`PT1H30M`, `PT90M`, `P2DT0.25S`). `null` for anything else: weeks, months, years, a sign, or
 * more milliseconds than a number holds exactly.
 */
export function durationToMilliseconds(value: unknown): number | null {
  const match = typeof value === 'string' ? DURATION_PATTERN.exec(value) : null
  if (!match) {
    return null
  }
  const [, days = 0, hours = 0, minutes = 0, seconds = 0, fraction = ''] = match
  const ms =
    Number(days) * DURATION_UNIT_MS.days +
    Number(hours) * DURATION_UNIT_MS.hours +
    Number(minutes) * DURATION_UNIT_MS.minutes +
    Number(seconds) * DURATION_UNIT_MS.seconds +
    Number(fraction.padEnd(3, '0'))
  return Number.isSafeInteger(ms) ? ms : null
}

/**
 * The HTML duration string of `ms`, rounded to whole milliseconds and balanced to `largestUnit`:
 * `PT48H` with hours on top, `P2D` with days. Units of zero are left out, and zero is `PT0S`.
 * `null` for a negative or non-finite number, or for more than `durationToMilliseconds` reads.
 */
export function durationFromMilliseconds(
  ms: number,
  largestUnit: DurationLargestUnit = 'hours',
): string | null {
  const whole = Math.round(ms)
  if (!Number.isSafeInteger(whole) || ms < 0) {
    return null
  }
  const { days, hours, minutes, seconds, milliseconds } = balanceDuration(whole, largestUnit)
  let clock = ''
  if (hours !== 0) {
    clock += `${hours}H`
  }
  if (minutes !== 0) {
    clock += `${minutes}M`
  }
  if (seconds !== 0 || milliseconds !== 0 || (clock === '' && days === 0)) {
    const fraction = milliseconds === 0 ? '' : `.${String(milliseconds).padStart(3, '0')}`
    clock += `${seconds}${fraction.replace(/0+$/, '')}S`
  }
  return `P${days === 0 ? '' : `${days}D`}${clock === '' ? '' : `T${clock}`}`
}

// Intl reads hidden and inherited properties. Leave getters and custom coercion to Intl alone.
function numberKey(options: Intl.NumberFormatOptions) {
  if (Object.getPrototypeOf(options) !== Object.prototype) return
  const entries = []
  for (const name of Object.getOwnPropertyNames(options).sort()) {
    const descriptor = Object.getOwnPropertyDescriptor(options, name)
    if (!descriptor || !('value' in descriptor)) return
    const { value } = descriptor
    if (value === undefined) continue
    if (typeof value !== 'string' && typeof value !== 'boolean' && !Number.isFinite(value)) return
    entries.push(name, value)
  }
  return JSON.stringify(entries)
}

/** A cached `Intl.NumberFormat`, English for a locale `Intl` does not take. */
export function getDurationNumberFormat(locale: string, options: Intl.NumberFormatOptions) {
  return durationFormat(locale, numberKey(options), (l) => new Intl.NumberFormat(l, options))
}

/** A cached `Intl.ListFormat` of a unit list. */
export function getDurationListFormat(locale: string, style: 'long' | 'short') {
  return durationFormat(locale, style, (l) => new Intl.ListFormat(l, { type: 'unit', style }))
}

function unitFormat(unit: DurationUnit, display: DurationUnitDisplay, locale: string) {
  return durationFormat(
    locale,
    `${unit}|${display}`,
    (l) =>
      new Intl.NumberFormat(l, {
        style: 'unit',
        unit: unit.slice(0, -1),
        unitDisplay: display,
        useGrouping: false,
      }),
  )
}

/** `5` with its unit: "5 minutes", "5 min", "5m". */
export function formatDurationUnit(
  value: number,
  unit: DurationUnit,
  display: DurationUnitDisplay,
  locale: string,
) {
  return unitFormat(unit, display, locale).format(value)
}

/** The parts of `value` with its unit. Some plurals of a locale have no number part. */
export function getDurationUnitParts(
  value: number,
  unit: DurationUnit,
  display: DurationUnitDisplay,
  locale: string,
) {
  return unitFormat(unit, display, locale).formatToParts(value)
}

/**
 * The long form of balanced units: each one that is not zero in its long unit word, joined as a
 * unit list ("1 hour, 30 minutes"); zero of `zeroUnit` when there is none. Milliseconds are left
 * out unless asked for.
 */
export function formatDurationLong(
  units: DurationUnits,
  locale: string,
  options: { milliseconds?: boolean | undefined; zeroUnit?: DurationUnit | undefined } = {},
) {
  const parts: string[] = []
  for (const unit of DURATION_UNITS) {
    if ((unit !== 'milliseconds' || options.milliseconds) && units[unit] !== 0) {
      parts.push(formatDurationUnit(units[unit], unit, 'long', locale))
    }
  }
  if (parts.length === 0) {
    return formatDurationUnit(0, options.zeroUnit ?? 'seconds', 'long', locale)
  }
  return getDurationListFormat(locale, 'long').format(parts)
}

/** The locale's separator of hours, minutes and seconds: ":" in `en`, "." in `fi`. */
export function getDurationSeparator(locale: string) {
  const formatter = durationFormat(
    locale,
    'time',
    (l) =>
      new Intl.DateTimeFormat(l, {
        hour: 'numeric',
        minute: 'numeric',
        second: 'numeric',
        hourCycle: 'h23',
        timeZone: 'UTC',
      }),
  )
  const parts = formatter.formatToParts(new Date(Date.UTC(2000, 0, 1, 1, 4, 5)))
  const hour = parts.findIndex((part) => part.type === 'hour')
  const hourSeparator = parts[hour + 1]
  const minuteSeparator = parts[hour + 3]
  if (
    hour >= 0 &&
    hourSeparator?.type === 'literal' &&
    parts[hour + 2]?.type === 'minute' &&
    minuteSeparator?.type === 'literal' &&
    parts[hour + 4]?.type === 'second' &&
    hourSeparator.value === minuteSeparator.value
  ) {
    return hourSeparator.value
  }
  return ':'
}

/** The locale's decimal separator, between the seconds and their fraction. */
export function getDurationDecimalSeparator(locale: string) {
  const parts = durationFormat(
    locale,
    'decimal',
    (l) => new Intl.NumberFormat(l, { minimumFractionDigits: 1 }),
  ).formatToParts(1.5)
  return parts.find((part) => part.type === 'decimal')?.value ?? '.'
}
