import { describe, expect, it, vi } from 'vitest'
import {
  addAvailabilityRanges,
  getAvailabilityActiveCell,
  getAvailabilityBand,
  getAvailabilityCellAttributes,
  getAvailabilityFormValue,
  getAvailabilityGridWarnings,
  getAvailabilityKeyTarget,
  getAvailabilityLegend,
  getAvailabilityPaint,
  getAvailabilityPaintStatus,
  getAvailabilityRectangle,
  getAvailabilityRectangleSelection,
  getAvailabilitySlot,
  getAvailabilitySlotDescription,
  getAvailabilitySlotLabel,
  getAvailabilitySlotState,
  isSameAvailability,
  normalizeAvailabilityRanges,
  paintAvailability,
  removeAvailabilityRanges,
  resolveAvailabilityGridModel,
} from '../src/availability-grid'
import type { AvailabilityGridInput, AvailabilityRange } from '../src/availability-grid'

const range = (day: AvailabilityRange['day'], start: string, end: string): AvailabilityRange => ({
  day,
  start,
  end,
})
const model = (input: Partial<AvailabilityGridInput> = {}) =>
  resolveAvailabilityGridModel({
    value: [],
    locale: 'en-US',
    minTime: '09:00',
    maxTime: '12:00',
    slotDuration: 30,
    ...input,
  })
// Node's ICU puts a narrow no-break space before AM.
const plain = (text: string | undefined) => text?.replace(/\u202f/g, ' ')

describe('ranges', () => {
  it('sorts weekdays before dates and merges what touches or overlaps', () => {
    expect(
      normalizeAvailabilityRanges([
        range('2026-12-21', '09:00', '10:00'),
        range(2, '10:00', '11:00'),
        range(2, '09:00', '10:00'),
        range(2, '10:30', '12:00'),
        range(0, '13:00', '24:00'),
        range(2, '13:00', '14:00'),
      ]),
    ).toEqual([
      range(0, '13:00', '24:00'),
      range(2, '09:00', '12:00'),
      range(2, '13:00', '14:00'),
      range('2026-12-21', '09:00', '10:00'),
    ])
  })

  it('leaves out ranges that are not valid', () => {
    expect(
      normalizeAvailabilityRanges([
        range(1, '22:00', '02:00'),
        range(1, '09:00', '09:00'),
        range(7 as never, '09:00', '10:00'),
        range('2026-02-30', '09:00', '10:00'),
        range(1, 'nine', '10:00'),
        null as never,
      ]),
    ).toEqual([])
    expect(normalizeAvailabilityRanges(null)).toEqual([])
  })

  it('does not change the ranges it is given', () => {
    const value = [range(1, '10:00', '11:00'), range(1, '09:00', '10:00')]
    const copy = structuredClone(value)
    addAvailabilityRanges(value, [range(1, '11:00', '12:00')])
    removeAvailabilityRanges(value, [range(1, '09:00', '12:00')])
    expect(value).toEqual(copy)
  })

  it('cuts a range in two where the middle is removed', () => {
    expect(
      removeAvailabilityRanges(
        [range(1, '09:00', '12:00'), range(2, '09:00', '12:00')],
        [range(1, '10:00', '10:30')],
      ),
    ).toEqual([range(1, '09:00', '10:00'), range(1, '10:30', '12:00'), range(2, '09:00', '12:00')])
  })

  it('compares and submits by the minutes covered', () => {
    const split = [range(1, '10:00', '11:00'), range(1, '09:00', '10:00')]
    const whole = [range(1, '09:00', '11:00')]
    expect(isSameAvailability(split, whole)).toBe(true)
    expect(isSameAvailability(split, [range(1, '09:00', '11:30')])).toBe(false)
    expect(getAvailabilityFormValue(split)).toBe(JSON.stringify(whole))
    expect(getAvailabilityFormValue([])).toBe('')
  })
})

describe('layout', () => {
  it("starts the week on the locale's first day, or on firstDayOfWeek", () => {
    const days = (input: Partial<AvailabilityGridInput>) => model(input).days.map(({ day }) => day)
    expect(days({})).toEqual([0, 1, 2, 3, 4, 5, 6])
    expect(days({ locale: 'de-DE' })).toEqual([1, 2, 3, 4, 5, 6, 0])
    expect(days({ firstDayOfWeek: 6 })).toEqual([6, 0, 1, 2, 3, 4, 5])
    expect(days({ days: [3, '2026-12-21', 3, 9 as never] })).toEqual([3, '2026-12-21'])
  })

  it('names weekdays and dates in the locale', () => {
    const [weekday, date] = model({ days: [1, '2026-12-21'] }).days
    expect(weekday).toMatchObject({ short: 'Mon', long: 'Monday' })
    expect(date.short).toBe('Mon, Dec 21')
    expect(date.long).toContain('Monday, December 21')
    expect(model({ days: [1], locale: 'tr-TR' }).days[0].long).toBe('Pazartesi')
  })

  it('keeps the short and full day names aligned through the last supported date', () => {
    const [day] = model({ days: ['275760-09-13'] }).days
    expect(day.long).toContain('Saturday, September 13')
    expect(day.short).toBe('Sat, Sep 13')
  })

  it('uses the same calendar for the short and full day names', () => {
    const [day] = model({ days: ['2026-12-21'], locale: 'en-US-u-ca-persian' }).days
    expect(day.long).toContain('Monday, December 21')
    expect(day.short).toBe('Mon, Dec 21')
  })

  it('divides the time shown into slots, the last one ending at maxTime', () => {
    const { rows } = model({ minTime: '22:30', maxTime: '24:00', slotDuration: 40 })
    expect(rows.map(({ time, end }) => [time, end])).toEqual([
      ['22:30', '23:10'],
      ['23:10', '23:50'],
      ['23:50', '24:00'],
    ])
    expect(model().rows.map(({ hourStart }) => hourStart)).toEqual([
      true,
      false,
      true,
      false,
      true,
      false,
    ])
    expect(plain(model().rows[0].label)).toBe('9:00 AM')
  })

  it('falls back to half-hour slots and warns about an infinite duration', () => {
    const grid = model({ slotDuration: Infinity })
    expect(grid.rows).toHaveLength(6)
    expect(grid.rows).toEqual(model().rows)
    expect(getAvailabilityGridWarnings(grid)).toEqual([expect.stringContaining('Infinity')])
  })

  it('keeps the layout object while the days and times are the same', () => {
    const first = model({ days: [1, 2] })
    const next = model({ days: [1, 2], value: [range(1, '09:00', '10:00')] })
    expect(next.layout).toBe(first.layout)
    expect(model({ days: [1, 3] }).layout).not.toBe(first.layout)
  })

  it('keeps the layout object of its model however many other layouts were made', () => {
    const first = model({ days: [1, 2] })
    for (let duration = 1; duration <= 40; duration += 1) model({ slotDuration: duration })
    const next = resolveAvailabilityGridModel({ ...first.input, value: [] }, first)
    expect(next.layout).toBe(first.layout)
  })

  it.each([
    {
      name: 'a range over midnight',
      input: { value: [range(1, '22:00', '02:00')] },
      text: '24:00',
    },
    { name: 'a repeated day', input: { days: [1, 1] as const }, text: 'days' },
    {
      name: 'a window that ends first',
      input: { minTime: '12:00', maxTime: '09:00' },
      text: 'whole day',
    },
    { name: 'a slot that does not divide', input: { slotDuration: 50 }, text: '50 minutes' },
    {
      name: 'a window not divisible by the default duration',
      input: { maxTime: '09:45', slotDuration: undefined },
      text: '30 minutes',
    },
    { name: 'one level', input: { levels: 1 }, text: 'at least 2' },
    {
      name: 'a level outside',
      input: { responses: [{ id: 'a', value: [] }], getLevel: () => 9 },
      text: 'counts 0, 1',
    },
  ])('warns about $name', ({ input, text }) => {
    const warnings = getAvailabilityGridWarnings(model(input))
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain(text)
  })

  it('does not warn about the defaults', () => {
    expect(
      getAvailabilityGridWarnings(resolveAvailabilityGridModel({ value: [], locale: 'en-US' })),
    ).toEqual([])
  })
})

describe('slots', () => {
  it('tells full, partial and the ends of a block', () => {
    const grid = model({ value: [range(1, '09:30', '10:45')] })
    const states = grid.rows.map(({ index }) =>
      getAvailabilitySlotState(grid, { day: 1, row: index }),
    )
    expect(states.map(({ selected }) => selected)).toEqual([false, true, true, false, false, false])
    expect(states.map(({ partial }) => partial)).toEqual([false, false, false, true, false, false])
    expect(states.map(({ rangeStart }) => rangeStart).indexOf(true)).toBe(1)
    expect(states.map(({ rangeEnd }) => rangeEnd).indexOf(true)).toBe(2)
  })

  it('finds a slot by its day and time only when the grid shows it', () => {
    const grid = model({ days: [1, '2026-12-21'] })
    expect(getAvailabilitySlot(grid, '2026-12-21', '09:30')).toEqual({ day: 1, row: 1 })
    expect(getAvailabilitySlot(grid, 2, '09:30')).toBe(null)
    expect(getAvailabilitySlot(grid, 1, '09:15')).toBe(null)
  })

  it('starts the tab stop on the first selected slot, else on the first', () => {
    expect(model().initialSlot).toEqual({ day: 0, row: 0 })
    expect(model({ value: [range(3, '10:00', '11:00')] }).initialSlot).toEqual({ day: 3, row: 2 })
    expect(model({ days: [] }).initialSlot).toBe(null)
  })
})

describe('painting', () => {
  it('adds and removes the slots of a rectangle drawn from any corner', () => {
    const grid = model()
    const rectangle = getAvailabilityRectangle({ day: 2, row: 3 }, { day: 1, row: 1 })
    const added = paintAvailability(grid, [], rectangle, 'add')
    expect(added).toEqual([range(1, '09:30', '11:00'), range(2, '09:30', '11:00')])
    expect(
      paintAvailability(
        grid,
        added,
        getAvailabilityRectangle({ day: 1, row: 2 }, { day: 1, row: 2 }),
        'remove',
      ),
    ).toEqual([range(1, '09:30', '10:00'), range(1, '10:30', '11:00'), range(2, '09:30', '11:00')])
  })

  it('keeps what the grid does not show', () => {
    const grid = model({ days: [1] })
    const value = [
      range(1, '08:00', '09:10'),
      range(1, '11:50', '13:00'),
      range(5, '09:00', '10:00'),
      range('2026-12-21', '09:00', '10:00'),
    ]
    expect(paintAvailability(grid, value, getAvailabilityBand(grid, {}), 'remove')).toEqual([
      range(1, '08:00', '09:00'),
      range(1, '12:00', '13:00'),
      range(5, '09:00', '10:00'),
      range('2026-12-21', '09:00', '10:00'),
    ])
  })

  it('skips unavailable slots', () => {
    const grid = model({ isSlotUnavailable: (day, time) => day === 1 && time === '10:00' })
    expect(paintAvailability(grid, [], getAvailabilityBand(grid, { day: 1 }), 'add')).toEqual([
      range(1, '09:00', '10:00'),
      range(1, '10:30', '12:00'),
    ])
  })

  it('removes with auto only when every slot that can be painted is selected', () => {
    const input = {
      value: [range(1, '09:00', '10:00'), range(1, '10:30', '12:00')],
      isSlotUnavailable: (_: unknown, time: string) => time === '10:00',
    }
    const column = getAvailabilityBand(model(), { day: 1 })
    expect(getAvailabilityRectangleSelection(model(input), column)).toBe('all')
    expect(getAvailabilityPaint(model(input), 'auto', column)).toBe('remove')
    const some = model({ value: input.value })
    expect(getAvailabilityRectangleSelection(some, column)).toBe('some')
    expect(getAvailabilityPaint(some, 'auto', column)).toBe('add')
    expect(getAvailabilityPaint(some, 'remove', column)).toBe('remove')
    expect(getAvailabilityPaint(model(input), 'add', column)).toBe('add')
    const none = model({ isSlotUnavailable: () => true })
    expect(getAvailabilityRectangleSelection(none, column)).toBe('none')
  })
})

describe('keys', () => {
  const from = { day: 2, row: 3 }
  it.each([
    { key: 'ArrowUp', to: { day: 2, row: 2 } },
    { key: 'ArrowDown', to: { day: 2, row: 4 } },
    { key: 'ArrowLeft', to: { day: 1, row: 3 } },
    { key: 'ArrowRight', to: { day: 3, row: 3 } },
    { key: 'PageUp', to: { day: 2, row: 1 } },
    { key: 'PageDown', to: { day: 2, row: 5 } },
    { key: 'Home', to: { day: 0, row: 3 } },
    { key: 'End', to: { day: 6, row: 3 } },
    { key: 'Home', ctrlKey: true, to: { day: 0, row: 0 } },
    { key: 'End', ctrlKey: true, to: { day: 6, row: 5 } },
    { key: 'ArrowUp', ctrlKey: true, to: null },
    { key: 'x', to: null },
  ])('$key (ctrl: $ctrlKey) moves to $to', ({ key, ctrlKey, to }) => {
    expect(getAvailabilityKeyTarget(model(), from, key, { ctrlKey })).toEqual(to)
  })

  it('swaps left and right right to left', () => {
    const grid = model({ rtl: true })
    expect(getAvailabilityKeyTarget(grid, from, 'ArrowLeft')).toEqual({ day: 3, row: 3 })
    expect(getAvailabilityKeyTarget(grid, from, 'ArrowRight')).toEqual({ day: 1, row: 3 })
  })

  it('reaches the headers from the edges only when asked, and never the corner', () => {
    const top = { day: 0, row: 0 }
    expect(getAvailabilityKeyTarget(model(), top, 'ArrowUp')).toEqual(top)
    const headers = { headers: true }
    expect(getAvailabilityKeyTarget(model(), top, 'ArrowUp', headers)).toEqual({ day: 0, row: -1 })
    expect(getAvailabilityKeyTarget(model(), top, 'ArrowLeft', headers)).toEqual({
      day: -1,
      row: 0,
    })
    const dayHeader = { day: 0, row: -1 }
    expect(getAvailabilityKeyTarget(model(), dayHeader, 'ArrowLeft', headers)).toEqual(dayHeader)
    const timeHeader = { day: -1, row: 0 }
    expect(getAvailabilityKeyTarget(model(), timeHeader, 'ArrowUp', headers)).toEqual(timeHeader)
    expect(getAvailabilityKeyTarget(model(), timeHeader, 'ArrowRight', headers)).toEqual(top)
  })
})

describe('texts', () => {
  const responses = [
    { id: 'a', label: 'Ada', value: [range(1, '09:00', '10:00')] },
    { id: 'b', label: 'Ben', value: [range(1, '09:00', '09:30')] },
    { id: 'c', label: 'Cem', value: [range(1, '09:15', '09:30')] },
  ]

  it('names a slot by its day and times', () => {
    expect(plain(getAvailabilitySlotLabel(model(), { day: 1, row: 1 }))).toBe(
      'Monday, 9:30 AM to 10:00 AM',
    )
  })

  it('counts and names only who is free for the whole slot', () => {
    const grid = model({ responses })
    const slot = { day: 1, row: 0 }
    expect(plain(getAvailabilitySlotLabel(grid, slot))).toBe(
      'Monday, 9:00 AM to 9:30 AM, 2 of 3 available',
    )
    expect(getAvailabilitySlotDescription(grid, slot)).toBe('Ada, Ben')
    expect(getAvailabilitySlotDescription(grid, { day: 2, row: 0 })).toBe(undefined)
    const active = getAvailabilityActiveCell(grid, slot)!
    expect(active).toMatchObject({ count: 2, total: 3, level: 3 })
    expect(plain(active.text)).toBe('Monday, 9:00 AM to 9:30 AM, 2 of 3 available: Ada, Ben')
  })

  it('shows only respondent names when the cell and count labels are empty', () => {
    const grid = model({ responses, labels: { cell: '', count: '' } })
    expect(getAvailabilityActiveCell(grid, { day: 1, row: 0 })!.text).toBe('Ada, Ben')
  })

  it('skips missing responses in the slot count, active cell and legend', () => {
    const answers: typeof responses = []
    answers[1] = responses[0]
    const grid = model({ responses: answers })
    const slot = { day: 1, row: 0 }
    expect(getAvailabilitySlotLabel(grid, slot)).toMatch(/1 of 1 available$/)
    expect(getAvailabilitySlotDescription(grid, slot)).toBe('Ada')
    expect(getAvailabilityActiveCell(grid, slot)).toMatchObject({ count: 1, total: 1, level: 4 })
    const dense = model({ responses: [responses[0]] })
    expect(getAvailabilityLegend(grid)).toEqual(getAvailabilityLegend(dense))
  })

  it('refreshes changed answers and keeps the layout and unchanged intervals', () => {
    const answers = [
      { id: 'a', label: 'Ada', value: [range(1, '09:00', '09:30')] },
      { id: 'b', label: 'Ben', value: [range(1, '10:00', '11:00')] },
    ]
    const first = model({ responses: answers })
    const slot = { day: 1, row: 0 }
    expect(getAvailabilitySlotDescription(first, slot)).toBe('Ada')
    answers[0].value = []
    const next = resolveAvailabilityGridModel(first.input, first)
    expect(next.layout).toBe(first.layout)
    expect(next.responses![1].days).toBe(first.responses![1].days)
    expect(getAvailabilitySlotState(next, slot)).toMatchObject({ count: 0, level: 0 })
    expect(getAvailabilitySlotDescription(next, slot)).toBeUndefined()
    const active = getAvailabilityActiveCell(next, slot)!
    expect(active).toMatchObject({ count: 0, total: 2, level: 0, available: [] })
    expect(plain(active.text)).toBe('Monday, 9:00 AM to 9:30 AM, 0 of 2 available')
  })

  it('refreshes intervals when the same range is edited in place', () => {
    const answer = range(1, '09:00', '09:30')
    const first = model({ responses: [{ id: 'a', label: 'Ada', value: [answer] }] })
    const slot = { day: 1, row: 1 }
    expect(getAvailabilitySlotDescription(first, slot)).toBeUndefined()
    answer.end = '10:00'
    const next = resolveAvailabilityGridModel(first.input, first)
    expect(getAvailabilitySlotDescription(next, slot)).toBe('Ada')
  })

  it('describes a partial selection beside the names of respondents', () => {
    const value = [range(1, '09:00', '09:15')]
    const slot = { day: 1, row: 0 }
    const grid = model({ value, responses, labels: { partial: 'Partly free' } })
    expect(getAvailabilitySlotDescription(grid, slot)).toBe('Partly free, Ada, Ben')
    expect(plain(getAvailabilityActiveCell(grid, slot)!.text)).toBe(
      'Monday, 9:00 AM to 9:30 AM, 2 of 3 available, Partly free: Ada, Ben',
    )
    const silent = model({ value, responses, labels: { partial: '' } })
    expect(getAvailabilitySlotDescription(silent, slot)).toBe('Ada, Ben')
    const poll = model({ value, responses, readOnly: true })
    expect(getAvailabilitySlotDescription(poll, slot)).toBe('Ada, Ben')
    expect(getAvailabilityActiveCell(poll, slot)!.text).not.toContain('Partially selected')
  })

  it('says that a slot is unavailable in ActiveCell, not in the name', () => {
    const grid = model({ isSlotUnavailable: () => true })
    const slot = { day: 1, row: 0 }
    expect(getAvailabilitySlotLabel(grid, slot)).not.toContain('unavailable')
    expect(getAvailabilityActiveCell(grid, slot)!.text).toMatch(/, unavailable$/)
    expect(getAvailabilityActiveCell(grid, { day: 1, row: -1 })).toBe(null)
  })

  it('tells what a rectangle of several slots did, and nothing for one', () => {
    const grid = model()
    const at = (day: number, row: number) => ({ day, row })
    expect(
      plain(getAvailabilityPaintStatus(grid, getAvailabilityRectangle(at(1, 0), at(3, 3)), 'add')),
    ).toBe('Added Monday to Wednesday, 9:00 AM to 11:00 AM')
    expect(
      plain(
        getAvailabilityPaintStatus(grid, getAvailabilityRectangle(at(1, 0), at(1, 1)), 'remove'),
      ),
    ).toBe('Removed Monday, 9:00 AM to 10:00 AM')
    expect(
      getAvailabilityPaintStatus(grid, getAvailabilityRectangle(at(1, 0), at(1, 0)), 'add'),
    ).toBe('')
  })

  it.each([
    { days: [1, 3], text: 'Monday. Wednesday' },
    { days: [3, 1], text: 'Wednesday. Monday' },
    { days: [6, 0], text: 'Saturday to Sunday' },
    { days: [1, '2026-12-22'], text: 'Monday. Tuesday, December 22, 2026' },
    {
      days: ['2026-12-21', '2026-12-23'],
      text: 'Monday, December 21, 2026. Wednesday, December 23, 2026',
    },
    {
      days: ['2026-12-31', '2027-01-01'],
      text: 'Thursday, December 31, 2026 to Friday, January 1, 2027',
    },
  ] as const)('announces only consecutive days together for $text', ({ days, text }) => {
    const grid = model({ days, labels: { added: '{days}' } })
    expect(getAvailabilityPaintStatus(grid, getAvailabilityBand(grid, {}), 'add')).toBe(text)
  })

  it('groups matching spans on adjacent days and skips blocked rows and days', () => {
    const grid = model({
      isSlotUnavailable: (day, time) => day === 3 || time === '10:00' || time === '11:30',
      labels: { added: '{days} + {start}–{end}', days: '{start}/{end}', removed: '' },
    })
    const area = getAvailabilityRectangle({ day: 1, row: 0 }, { day: 4, row: 5 })
    expect(plain(getAvailabilityPaintStatus(grid, area, 'add'))).toBe(
      'Monday/Tuesday + 9:00 AM–10:00 AM. Monday/Tuesday + 10:30 AM–11:30 AM. ' +
        'Thursday + 9:00 AM–10:00 AM. Thursday + 10:30 AM–11:30 AM',
    )
    expect(getAvailabilityPaintStatus(grid, area, 'remove')).toBe('')
    const single = getAvailabilityRectangle({ day: 2, row: 4 }, { day: 3, row: 5 })
    expect(getAvailabilityPaintStatus(grid, single, 'add')).toBe('')
  })

  it('gives each level of the legend the counts it covers', () => {
    const people = Array.from({ length: 8 }, (_, id) => ({ id: String(id), value: [] }))
    expect(getAvailabilityLegend(model({ responses: people })).map(({ text }) => text)).toEqual([
      'None',
      '1',
      '2 to 3',
      '4 to 5',
      '6 to 8',
    ])
  })

  it('gives a level no count reaches no text', () => {
    const people = ['a', 'b'].map((id) => ({ id, value: [] }))
    expect(getAvailabilityLegend(model({ responses: people })).map(({ text }) => text)).toEqual([
      'None',
      '',
      '',
      '1',
      '2',
    ])
  })
})

describe('cell attributes', () => {
  const idle = { tabStop: false, highlighted: false, preview: null }
  const slot = { day: 1, row: 0 }

  it('ignores ranges past midnight when describing a partial slot and sparse responses', () => {
    const invalid = range(1, '23:30', '24:00:01')
    const responses: { id: string; value: AvailabilityRange[] }[] = []
    responses[1] = { id: 'a', value: [invalid] }
    const grid = model({
      minTime: '23:30',
      maxTime: '24:00',
      value: [range(1, '23:30', '23:45'), invalid],
      responses,
    })
    expect(getAvailabilityCellAttributes(grid, slot, idle)).toMatchObject({
      'aria-label': expect.stringMatching(/0 of 1 available$/),
      'aria-description': 'Partially selected',
      'aria-selected': 'false',
    })
    expect(getAvailabilityActiveCell(grid, slot)).toMatchObject({ count: 0, total: 1 })
  })

  it('checks each answer once for the cell attributes and once for the active cell', () => {
    const grid = model({
      responses: [
        { id: 'a', label: 'Ada', value: [range(1, '09:00', '09:30')] },
        { id: 'b', label: 'Ben', value: [] },
      ],
    })
    const [ada, ben] = grid.responses!.map(({ days }) => vi.spyOn(days, 'get'))
    expect(getAvailabilityCellAttributes(grid, slot, idle)).toMatchObject({
      'aria-label': expect.stringMatching(/1 of 2 available$/),
      'aria-description': 'Ada',
      'data-level': '3',
    })
    expect(ada).toHaveBeenCalledTimes(1)
    expect(ben).toHaveBeenCalledTimes(1)
    expect(getAvailabilityActiveCell(grid, slot)).toMatchObject({
      count: 1,
      level: 3,
      available: [grid.responses![0].source],
      text: expect.stringMatching(/1 of 2 available: Ada$/),
    })
    expect(ada).toHaveBeenCalledTimes(2)
    expect(ben).toHaveBeenCalledTimes(2)
  })

  it('says whether a slot is selected', () => {
    const grid = model({ value: [range(1, '09:00', '09:30')] })
    expect(getAvailabilityCellAttributes(grid, slot, idle)).toMatchObject({
      role: 'gridcell',
      tabindex: '-1',
      'aria-selected': 'true',
      'data-selected': '',
      'data-day': '1',
      'data-time': '09:00',
      'data-hour-start': '',
    })
    expect(getAvailabilityCellAttributes(grid, { day: 1, row: 1 }, idle)['aria-selected']).toBe(
      'false',
    )
  })

  it('leaves an unavailable slot without a selection or a preview', () => {
    const attributes = getAvailabilityCellAttributes(
      model({ isSlotUnavailable: () => true }),
      slot,
      {
        ...idle,
        tabStop: true,
        preview: 'add',
      },
    )
    expect(attributes).toMatchObject({
      'aria-disabled': 'true',
      'aria-selected': undefined,
      'data-preview': undefined,
      tabindex: '0',
    })
  })

  it('reads the count in place of the selection on a read-only heat grid', () => {
    const responses = [{ id: 'a', value: [range(1, '09:00', '10:00')] }]
    const read = (input: Partial<AvailabilityGridInput>) =>
      getAvailabilityCellAttributes(model(input), slot, idle)
    expect(read({ readOnly: true, responses })['aria-selected']).toBe(undefined)
    expect(read({ responses })['aria-selected']).toBe('false')
    expect(read({ readOnly: true })['aria-selected']).toBe('false')
    expect(read({ responses })).toMatchObject({
      'data-level': '4',
      style: '--availability-grid-level: 4',
    })
  })

  it('takes a disabled grid out of the tab order', () => {
    const attributes = getAvailabilityCellAttributes(model({ disabled: true }), slot, {
      ...idle,
      tabStop: true,
    })
    expect(attributes.tabindex).toBe(undefined)
  })
})
