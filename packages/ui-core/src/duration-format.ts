const formatters = new Map<string, object>()

/** Known duration formats use their own keys so ticking timers never inspect an options bag. */
export function durationFormat<T extends object>(
  locale: string,
  format: string | undefined,
  create: (locales: string | string[]) => T,
): T {
  const key = format === undefined ? undefined : `${format}|${locale}`
  const cached = key === undefined ? undefined : formatters.get(key)
  if (cached) return cached as T
  let formatter: T
  try {
    formatter = create([locale, 'en-US'])
  } catch {
    formatter = create('en-US')
  }
  if (key !== undefined) formatters.set(key, formatter)
  return formatter
}
