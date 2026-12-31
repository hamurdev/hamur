import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SCHEDULER_LABELS,
  REASONS,
  addMinutes,
  applySchedulerGrabKey,
  applySchedulerPointerDelta,
  extendSchedulerSelection,
  formatSchedulerDay,
  formatSchedulerMinutes,
  fromSchedulerMinutes,
  getSchedulerAnnouncement,
  getSchedulerDefaultSelection,
  getSchedulerEventElementId,
  getSchedulerEventLabel,
  getSchedulerGridData,
  getSchedulerKeyTarget,
  getSchedulerMoreLabel,
  getSchedulerNavigation,
  getSchedulerRange,
  getSchedulerRangeSlots,
  getSchedulerSegments,
  getSchedulerSlotEnd,
  getSchedulerSlotLabel,
  getSchedulerSlots,
  getSchedulerTabStop,
  isSchedulerDateOnly,
  isSameSchedulerRange,
  isSchedulerEmpty,
  isSchedulerRangeAvailable,
  isSchedulerRangeInView,
  isSchedulerSlotInRange,
  isSchedulerSlotUnavailable,
  layoutSchedulerSegments,
  moveSchedulerEvent,
  parseSchedulerTime,
  placeSchedulerEvent,
  resizeSchedulerEvent,
  resolveSchedulerModel,
  snapSchedulerMinutes,
  toSchedulerMinutes,
} from '../src'
import type { DateString, DateTimeString, SchedulerEvent, SchedulerModelInput } from '../src'

const WEEK = { firstDay: 0, weekend: [0, 6], agendaDays: 7, fixedWeeks: false }

function model(input: Partial<SchedulerModelInput> = {}) {
  return resolveSchedulerModel({
    view: 'week',
    date: '2026-11-10' as DateString,
    events: [],
    value: null,
    slotDuration: 30,
    snapDuration: 15,
    largeStep: 60,
    defaultEventDuration: 60,
    minTime: '08:00',
    maxTime: '14:00',
    agendaDays: 7,
    fixedWeeks: false,
    locale: 'en-US',
    rtl: false,
    today: '2026-11-10' as DateString,
    now: null,
    readOnly: false,
    disabled: false,
    labels: DEFAULT_SCHEDULER_LABELS,
    ...input,
  })
}

const event = (id: string, start: string, end: string, extra: Partial<SchedulerEvent> = {}) =>
  ({ id, title: id, start, end, ...extra }) as SchedulerEvent

describe('scheduler', () => {
  it('adds the today-press reason', () => {
    expect(REASONS.todayPress).toBe('today-press')
  })

  it('moves a timed event by whole dates in month view, preserving hours outside the week window', () => {
    const range = { start: '2026-11-10T18:00', end: '2026-11-10T19:00' }
    const next = { start: '2026-11-11T18:00', end: '2026-11-11T19:00' }
    const month = model({ view: 'month', events: [event('late', range.start, range.end)] })
    expect(month.segments).toHaveLength(1)
    expect(applySchedulerPointerDelta(month, range, 'move', 1, 0)).toEqual(next)
    expect(applySchedulerGrabKey(month, range, 'move', { type: 'days', delta: 1 })).toEqual(next)
    expect(placeSchedulerEvent(month, range, 'move', '2026-11-11')).toEqual(next)
    expect(placeSchedulerEvent(month, range, 'resize-end', '2026-11-11')).toBeNull()
    expect(applySchedulerPointerDelta(month, range, 'move', 0, 5)).toBeNull()
    expect(isSchedulerRangeInView(model(), next)).toBe(false)
    expect(placeSchedulerEvent(model(), range, 'move', '2026-11-11')).toBeNull()
  })

  it('bounds the last slot for selection, availability, overlap and end resizing', () => {
    const start = '2026-11-10T14:00'
    const end = '2026-11-10T14:15'
    const week = model({ maxTime: '14:15', isSlotUnavailable: (_, to) => to > end })
    const selection = getSchedulerDefaultSelection(week, start)
    expect(selection).toEqual({ start, end })
    expect(isSchedulerRangeInView(week, selection)).toBe(true)
    expect(getSchedulerSlotEnd(week, start)).toBe(end)
    expect(isSchedulerSlotUnavailable(week, start)).toBe(false)
    const outside = { start: end, end: '2026-11-10T14:20' }
    expect(isSchedulerSlotInRange(week, start, outside)).toBe(false)
    expect(getSchedulerRangeSlots(week, outside)).toEqual([])
    const range = { start: '2026-11-10T13:00', end: start }
    expect(placeSchedulerEvent(week, range, 'resize-end', start)).toEqual({
      start: range.start,
      end,
    })
  })

  it('distinguishes all-day ranges from timed midnight ranges', () => {
    const days = { start: '2026-11-10', end: '2026-11-11' }
    const timed = { start: '2026-11-10T00:00', end: '2026-11-11T00:00' }
    expect(isSameSchedulerRange(days, timed)).toBe(false)
    expect(isSameSchedulerRange(timed, { ...timed, end: '2026-11-10T24:00' })).toBe(true)
  })

  it('generates distinct event references for punctuation and literal escapes', () => {
    const ids = ['a:b', 'a/b', 'a_b', 'a_3a_b'].map((id) =>
      getSchedulerEventElementId('cal', id, '2026-11-10'),
    )
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('announces the end date overnight and distinguishes moves a week apart', () => {
    const range = { start: '2026-11-10T22:00', end: '2026-11-11T02:00' }
    const labels = DEFAULT_SCHEDULER_LABELS
    const locale = 'en-US'
    const selected = getSchedulerAnnouncement({ type: 'selected', range }, labels, locale)
    expect(selected).toContain(formatSchedulerDay(locale, range.start))
    expect(selected).toContain(formatSchedulerDay(locale, range.end))
    const previous = moveSchedulerEvent(range, 0, -7)
    const moved = getSchedulerAnnouncement(
      { type: 'moved', title: 'Call', previous, range },
      labels,
      locale,
    )
    expect(moved).toContain(formatSchedulerDay(locale, previous.start))
    expect(moved).toContain(formatSchedulerDay(locale, range.start))
  })

  it('checks timed month drops against occupied days up to the exclusive end', () => {
    const month = model({ view: 'month', isSlotUnavailable: (day) => day === '2026-11-11' })
    const start = '2026-11-10T10:00' as DateTimeString
    expect(
      isSchedulerRangeAvailable(month, { start, end: '2026-11-11T11:00' as DateTimeString }),
    ).toBe(false)
    expect(
      isSchedulerRangeAvailable(month, { start, end: '2026-11-11T00:00' as DateTimeString }),
    ).toBe(true)
  })

  describe('wall-clock values', () => {
    it('parses times, accepting 24:00 as the end of the day and refusing the rest', () => {
      expect(parseSchedulerTime('09:30')).toBe(570)
      expect(parseSchedulerTime('24:00')).toBe(1440)
      expect(parseSchedulerTime('24:30')).toBe(null)
      expect(parseSchedulerTime('9:30')).toBe(null)
      expect(parseSchedulerTime(930)).toBe(null)
      expect(formatSchedulerMinutes(1440)).toBe('24:00')
    })

    it('rolls minutes over days without Date', () => {
      expect(addMinutes('2026-11-10T23:30' as DateTimeString, 60)).toBe('2026-11-11T00:30')
      expect(addMinutes('2026-12-31T23:00' as DateTimeString, 120)).toBe('2027-01-01T01:00')
      expect(addMinutes('2026-11-10T00:15' as DateTimeString, -30)).toBe('2026-11-09T23:45')
    })

    it('keeps the first minute of year 10000 reversible across the year boundary', () => {
      const midnight = toSchedulerMinutes('9999-12-31T23:59')! + 1
      expect(fromSchedulerMinutes(midnight)).toBe('10000-01-01T00:00')
      expect(toSchedulerMinutes('10000-01-01')).toBe(midnight)
      expect(toSchedulerMinutes('10000-01-01 09:30')).toBe(midnight + 570)
      expect(addMinutes('10000-01-01T00:00', -1)).toBe('9999-12-31T23:59')
      expect(toSchedulerMinutes('275760-09-13')).toBe(100_000_000 * 1440)
      expect(toSchedulerMinutes('275760-09-14')).toBeNull()
      expect(toSchedulerMinutes('10000-01-01X09:30')).toBeNull()
    })

    it('excludes the midnight ending a month selection across year 10000', () => {
      const month = model({ view: 'month', date: '10000-01-01' })
      expect(
        getSchedulerRangeSlots(month, { start: '9999-12-31T23:00', end: '10000-01-02T00:00' }),
      ).toEqual(['9999-12-31', '10000-01-01'])
    })

    it('snaps to the nearest step', () => {
      expect(snapSchedulerMinutes(22, 15)).toBe(15)
      expect(snapSchedulerMinutes(23, 15)).toBe(30)
      expect(snapSchedulerMinutes(-7, 15)).toBe(0)
      expect(Object.is(snapSchedulerMinutes(-7, 15), -0)).toBe(false)
    })
  })

  describe('range and navigation', () => {
    it.each([
      { view: 'day', start: '2026-11-10', end: '2026-11-10', count: 1 },
      { view: 'week', start: '2026-11-08', end: '2026-11-14', count: 7 },
      { view: 'workWeek', start: '2026-11-09', end: '2026-11-13', count: 5 },
      { view: 'month', start: '2026-11-01', end: '2026-12-05', count: 35 },
      { view: 'agenda', start: '2026-11-10', end: '2026-11-16', count: 7 },
    ] as const)('gives the $view range with an inclusive end', ({ view, start, end, count }) => {
      const range = getSchedulerRange(view, '2026-11-10' as DateString, WEEK)
      expect(range.start).toBe(start)
      expect(range.end).toBe(end)
      expect(range.days).toHaveLength(count)
    })

    it('pads the month to six weeks with fixedWeeks', () => {
      const range = getSchedulerRange('month', '2026-11-10' as DateString, {
        ...WEEK,
        fixedWeeks: true,
      })
      expect(range.days).toHaveLength(42)
    })

    it('steps by a day, a week, a clamped month and the agenda length', () => {
      expect(getSchedulerNavigation('day', '2026-11-10' as DateString, 1)).toBe('2026-11-11')
      expect(getSchedulerNavigation('week', '2026-11-10' as DateString, -1)).toBe('2026-11-03')
      expect(getSchedulerNavigation('month', '2026-01-31' as DateString, 1)).toBe('2026-02-28')
      expect(getSchedulerNavigation('agenda', '2026-11-10' as DateString, 1, 3)).toBe('2026-11-13')
    })
  })

  describe('slots', () => {
    it.each([Infinity, Number.NaN, 0.1])('uses default steps for unusable minutes %s', (value) => {
      const week = model({
        slotDuration: value,
        snapDuration: value,
        largeStep: value,
        defaultEventDuration: value,
      })
      expect(week.slots).toEqual(model().slots)
      expect(week).toMatchObject({
        slotDuration: 30,
        snapDuration: 15,
        largeStep: 60,
        defaultEventDuration: 60,
      })
      expect(getSchedulerDefaultSelection(week, '2026-11-10T08:00').end).toBe('2026-11-10T09:00')
    })

    it('uses the same whole-minute steps for generated slots and keyboard navigation', () => {
      const week = model({ slotDuration: 1.5, maxTime: '08:07' })
      const rows = getSchedulerGridData(week).rows
      expect(rows.map((row) => row.time)).toEqual(['08:00', '08:02', '08:04', '08:06'])
      expect(getSchedulerKeyTarget(week, rows[1].slots[0].start, 'ArrowDown')).toEqual({
        slot: rows[2].slots[0].start,
      })
    })

    it('uses the default slot size for layout with a non-finite duration', () => {
      const segments = getSchedulerSegments(
        [event('a', '2026-11-10T09:15', '2026-11-10T10:15')],
        ['2026-11-10'] as DateString[],
        { minTime: '08:00', maxTime: '14:00' },
      )
      const [layout] = layoutSchedulerSegments(segments, {
        minTime: '08:00',
        slotDuration: Infinity,
      })
      expect(layout).toMatchObject({ offset: 0.5, span: 2 })
    })

    it('rounds a window that is not a multiple of slotDuration up', () => {
      expect(getSchedulerSlots({ minTime: '08:00', maxTime: '14:15', slotDuration: 30 })).toEqual(
        expect.objectContaining({ min: 480, max: 855, rowCount: 13 }),
      )
      expect(
        getSchedulerSlots({ minTime: '00:00', maxTime: '24:00', slotDuration: 60 }).rowCount,
      ).toBe(24)
    })
  })

  describe('segments and layout', () => {
    it('splits an event past midnight and flags the clipped ends', () => {
      const segments = getSchedulerSegments(
        [event('late', '2026-11-10T22:00', '2026-11-11T02:00')],
        ['2026-11-10', '2026-11-11'] as DateString[],
        { minTime: '00:00', maxTime: '24:00' },
      )
      expect(segments).toEqual([
        expect.objectContaining({ date: '2026-11-10', clippedStart: false, clippedEnd: true }),
        expect.objectContaining({ date: '2026-11-11', clippedStart: true, clippedEnd: false }),
      ])
    })

    it('clips at the window and drops an event wholly outside it', () => {
      const segments = getSchedulerSegments(
        [
          event('early', '2026-11-10T06:00', '2026-11-10T09:00'),
          event('night', '2026-11-10T20:00', '2026-11-10T21:00'),
        ],
        ['2026-11-10'] as DateString[],
        { minTime: '08:00', maxTime: '18:00' },
      )
      expect(segments).toEqual([
        expect.objectContaining({ id: 'early', start: '2026-11-10T08:00', clippedStart: true }),
      ])
    })

    it('gives a one-day all-day event with an exclusive end one segment', () => {
      const segments = getSchedulerSegments(
        [event('holiday', '2026-11-10', '2026-11-11')],
        ['2026-11-10', '2026-11-11'] as DateString[],
        { minTime: '08:00', maxTime: '14:00' },
      )
      expect(segments).toEqual([expect.objectContaining({ date: '2026-11-10', allDay: true })])
    })

    it('lays overlapping events out in columns and lets touching ones share a column', () => {
      const days = ['2026-11-10'] as DateString[]
      const window = { minTime: '08:00', maxTime: '14:00' }
      const layout = layoutSchedulerSegments(
        getSchedulerSegments(
          [
            event('a', '2026-11-10T09:00', '2026-11-10T10:00'),
            event('b', '2026-11-10T09:30', '2026-11-10T10:30'),
            event('c', '2026-11-10T10:00', '2026-11-10T11:00'),
            event('d', '2026-11-10T12:00', '2026-11-10T13:00'),
          ],
          days,
          window,
        ),
        { minTime: '08:00', slotDuration: 30 },
      )
      const byId = Object.fromEntries(layout.map((entry) => [entry.id, entry]))
      expect(byId.a).toEqual(expect.objectContaining({ column: 0, columns: 2, offset: 0, span: 2 }))
      expect(byId.b).toEqual(expect.objectContaining({ column: 1, columns: 2, offset: 0 }))
      expect(byId.c).toEqual(expect.objectContaining({ column: 0, columns: 2 }))
      expect(byId.d).toEqual(expect.objectContaining({ column: 0, columns: 1 }))
    })
  })

  describe('moves and resizes', () => {
    const range = { start: '2026-11-10T09:30', end: '2026-11-10T10:00' }

    it('moves by minutes and days, and all-day events by days', () => {
      expect(moveSchedulerEvent(range, 15, 1)).toEqual({
        start: '2026-11-11T09:45',
        end: '2026-11-11T10:15',
      })
      expect(moveSchedulerEvent({ start: '2026-11-10', end: '2026-11-11' }, 0, 2)).toEqual({
        start: '2026-11-12',
        end: '2026-11-13',
      })
    })

    it('never lets the start pass the end and keeps one snap at least', () => {
      expect(resizeSchedulerEvent(range, 'end', 30, { minDuration: 15 })).toEqual({
        start: range.start,
        end: '2026-11-10T10:30',
      })
      expect(resizeSchedulerEvent(range, 'start', 30, { minDuration: 15 })).toBe(null)
      expect(resizeSchedulerEvent(range, 'start', 15, { minDuration: 15 })).toEqual({
        start: '2026-11-10T09:45',
        end: range.end,
      })
    })

    it('selects from the anchor to the end of the head slot in either direction', () => {
      expect(extendSchedulerSelection('2026-11-10T09:00', '2026-11-10T10:00', 30)).toEqual({
        start: '2026-11-10T09:00',
        end: '2026-11-10T10:30',
      })
      expect(extendSchedulerSelection('2026-11-10T09:00', '2026-11-10T08:00', 30)).toEqual({
        start: '2026-11-10T08:00',
        end: '2026-11-10T09:30',
      })
    })
  })

  describe('labels', () => {
    it('names an event with “to”, a slot with its count, and the MoreButton', () => {
      const standup = event('standup', '2026-11-10T09:30', '2026-11-10T10:00', {
        title: 'Standup',
      })
      expect(getSchedulerEventLabel(standup, 'en-US', DEFAULT_SCHEDULER_LABELS)).toBe(
        'Standup, 9:30 AM to 10:00 AM, Tuesday, November 10, 2026',
      )
      expect(
        getSchedulerSlotLabel('en-US', '2026-11-10T09:30', DEFAULT_SCHEDULER_LABELS, {
          count: 2,
          kind: 'timed',
        }),
      ).toBe('Tuesday, November 10, 9:30 AM, 2 events')
      expect(
        getSchedulerSlotLabel('en-US', '2026-11-10', DEFAULT_SCHEDULER_LABELS, {
          count: 0,
          kind: 'allDay',
        }),
      ).toBe('Tuesday, November 10, all day')
      expect(getSchedulerMoreLabel('en-US', DEFAULT_SCHEDULER_LABELS, '2026-11-10', 3)).toBe(
        '3 more events on Tuesday, November 10',
      )
    })
  })

  describe('model', () => {
    it('keeps timed and all-day slots, navigation and labels on a six-digit year', () => {
      const date = '100000-01-01'
      const day = model({
        view: 'day',
        date,
        today: date,
        now: '100000-01-01T09:10',
        events: [
          event('meeting', '100000-01-01T09:00', '100000-01-01T10:00'),
          event('holiday', date, '100000-01-02'),
        ],
      })
      expect(isSchedulerDateOnly(date)).toBe(true)
      expect(day.slotSegments.get(date)?.[0].id).toBe('holiday')
      expect(day.slotSegments.get('100000-01-01T09:00')?.[0].id).toBe('meeting')
      expect(getSchedulerTabStop(day, null)).toBe('100000-01-01T09:00')
      expect(getSchedulerGridData(day).now?.date).toBe(date)
      expect(getSchedulerKeyTarget(day, '100000-01-01T09:00', 'ArrowDown')).toEqual({
        slot: '100000-01-01T09:30',
      })
      expect(formatSchedulerDay('en-US', '100000-01-01T09:00')).toBe('Saturday, January 1')
    })

    it('puts the tab stop on today’s slot holding now, else today’s first slot', () => {
      expect(getSchedulerTabStop(model({ now: '2026-11-10T09:10' as DateTimeString }), null)).toBe(
        '2026-11-10T09:00',
      )
      expect(getSchedulerTabStop(model(), null)).toBe('2026-11-10T08:00')
      expect(getSchedulerTabStop(model({ today: '2026-12-01' as DateString }), null)).toBe(
        '2026-11-08T08:00',
      )
    })

    it('finds an open time on another day and keeps an entry point when fully booked', () => {
      const now = '2026-11-10T09:10'
      const open = '2026-11-11T09:30'
      const week = model({ now, isSlotUnavailable: (start) => start !== open })
      expect(getSchedulerTabStop(week, null)).toBe(open)
      expect(getSchedulerTabStop(model({ now, isSlotUnavailable: () => true }), null)).toBe(
        '2026-11-10T09:00',
      )
    })

    it('skips unavailable times in row order from both ends of a week', () => {
      const week = model({
        isSlotUnavailable: (start) => start === '2026-11-08T08:00' || start === '2026-11-14T13:30',
      })
      const from = '2026-11-10T09:00'
      expect(getSchedulerKeyTarget(week, from, 'Home', { ctrlKey: true })?.slot).toBe(
        '2026-11-09T08:00',
      )
      expect(getSchedulerKeyTarget(week, from, 'End', { ctrlKey: true })?.slot).toBe(
        '2026-11-13T13:30',
      )
    })

    it('gives the grid model rows, all-day cells and now', () => {
      const grid = getSchedulerGridData(model({ now: '2026-11-10T09:10' as DateTimeString }))
      expect(grid.days).toHaveLength(7)
      expect(grid.rows).toHaveLength(12)
      expect(grid.rows[0].slots).toHaveLength(7)
      expect(grid.rows[2]).toEqual(expect.objectContaining({ time: '09:00', hourStart: true }))
      expect(grid.rows[3].hourStart).toBe(false)
      expect(grid.allDay).toHaveLength(7)
      expect(grid.now?.date).toBe('2026-11-10')
      expect(grid.now?.offset).toBeCloseTo(70 / 360, 5)
    })

    it('has no days and is empty without a date', () => {
      const empty = model({ date: null, today: null })
      expect(empty.days).toHaveLength(0)
      expect(isSchedulerEmpty(empty)).toBe(true)
    })

    it('moves keys inside the grid and into the next range with Page Down', () => {
      const week = model()
      expect(getSchedulerKeyTarget(week, '2026-11-10T09:00', 'ArrowRight')).toEqual({
        slot: '2026-11-11T09:00',
      })
      expect(getSchedulerKeyTarget(week, '2026-11-10T09:00', 'ArrowDown')).toEqual({
        slot: '2026-11-10T09:30',
      })
      expect(getSchedulerKeyTarget(week, '2026-11-10T09:00', 'PageDown')).toEqual({
        slot: '2026-11-17T09:00',
        date: '2026-11-17',
      })
      expect(getSchedulerKeyTarget(model({ rtl: true }), '2026-11-10T09:00', 'ArrowRight')).toEqual(
        { slot: '2026-11-09T09:00' },
      )
    })
  })
})
