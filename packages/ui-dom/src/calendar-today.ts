import type { DateString } from '@hamur/ui-core'
import type { Context } from '@hamur/ui-core/primitive/index'

function formatter(timeZone?: string): Intl.DateTimeFormat {
  const fields = { year: 'numeric', month: '2-digit', day: '2-digit' } as const
  try {
    return new Intl.DateTimeFormat('en-US', { ...fields, timeZone })
  } catch {
    return new Intl.DateTimeFormat('en-US', fields)
  }
}

function dateOf(format: Intl.DateTimeFormat, now: number): DateString {
  const parts = format.formatToParts(now)
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '01'
  return `${get('year').padStart(4, '0')}-${get('month')}-${get('day')}` as DateString
}

/** The date of today in a time zone (the runtime's when missing). Reads the clock: call it after mount. */
export function getTodayDate(timeZone?: string): DateString {
  return dateOf(formatter(timeZone), Date.now())
}

export interface CalendarClock {
  day?: { zone: string | undefined; date: DateString; since: number; until: number }
}

function currentDay(clock: CalendarClock, zone?: string) {
  const now = Date.now()
  const { day } = clock
  if (day && day.zone === zone && day.since <= now && now < day.until) return day
  const format = formatter(zone)
  // Midnight can be skipped or repeated. Locate the first instant with a different local date.
  const label = format.format(now)
  let start = now
  let until = now + 36 * 3600000
  while (until - start > 1) {
    const mid = Math.floor((start + until) / 2)
    if (format.format(mid) === label) start = mid
    else until = mid
  }
  return (clock.day = { zone, date: dateOf(format, now), since: now, until })
}

export function calendarToday<T extends string>(
  state: { hydrated: boolean; clock?: CalendarClock },
  options: { today?: T | undefined; timeZone?: string | undefined },
) {
  if (options.today != null) return options.today
  if (!state.hydrated) return null
  return currentDay(state.clock ?? {}, options.timeZone).date
}

/** The user and agent APIs of a mounted instance share a single midnight timer. */
export function watchCalendarToday({
  instance,
  set,
  source,
}: Pick<Context<{}, { clock: CalendarClock }>, 'source' | 'instance' | 'set'>) {
  if (instance.host.env !== 'browser') return
  if (source === 'agent') return void instance.api
  const doc = instance.host.document ?? globalThis.document
  let timer: ReturnType<typeof setTimeout>
  const refresh = () => set('clock', {})
  // The wall clock or the system time zone may have changed while the page was hidden.
  const resume = () => {
    if (!doc.hidden) refresh()
  }
  const clear = () => {
    clearTimeout(timer)
    doc?.removeEventListener('visibilitychange', resume)
  }
  const stop = instance.watch((tracker) => {
    clear()
    const { state, options } = instance.view(tracker)
    if (!state.hydrated || options.today != null) return
    const { until } = currentDay(state.clock, options.timeZone as string | undefined)
    timer = setTimeout(refresh, until - Date.now())
    doc?.addEventListener('visibilitychange', resume)
  })
  instance.own(() => {
    clear()
    stop()
  })
}
