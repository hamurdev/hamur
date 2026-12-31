const formatters = new Map<string, Intl.DateTimeFormat>()

/** The locale's formatter in UTC, so a wall-clock value never shifts. */
export function getWallClockFormatter(locale: string, options: Intl.DateTimeFormatOptions) {
  const key = `${locale}|${JSON.stringify(options)}`
  let formatter = formatters.get(key)
  if (!formatter) {
    try {
      formatter = new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' })
    } catch {
      formatter = new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' })
    }
    formatters.set(key, formatter)
  }
  return formatter
}

export function getGregorianFormatter(locale: string, options: Intl.DateTimeFormatOptions) {
  return getWallClockFormatter(locale, { ...options, calendar: 'gregory' })
}
