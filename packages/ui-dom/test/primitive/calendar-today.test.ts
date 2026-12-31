// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createInstance } from '@hamur/ui-core/primitive/index'
import type { AnyInstance, Primitive } from '@hamur/ui-core/primitive/index'
import { calendarHeatmapModel, calendarHeatmapPrimitive } from '../../src/calendar-heatmap'
import { calendarModel, calendarPrimitive } from '../../src/calendar-primitive'
import { datePickerPrimitive } from '../../src/date-picker'
import { pickerModel } from '../../src/picker-primitive'
import { bindPart } from '../../src/primitive'
import { weekCalendarModel, weekCalendarPrimitive } from '../../src/week-calendar'
import { weekPickerModel, weekPickerPrimitive } from '../../src/week-picker'
import { mount } from './mount'

const instances: AnyInstance[] = []

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-03-08T04:59:59Z'))
})
afterEach(() => {
  for (const instance of instances.splice(0)) instance.destroy()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const zone = 'America/New_York'
function create(primitive: Primitive, options: Record<string, unknown> = { timeZone: zone }) {
  const instance = createInstance(primitive, { host: { env: 'browser' }, options })
  instances.push(instance)
  instance.keep()
  void instance.api
  return instance
}

it.each([
  { name: 'Calendar', primitive: calendarPrimitive, model: calendarModel },
  { name: 'WeekCalendar', primitive: weekCalendarPrimitive, model: weekCalendarModel },
  { name: 'WeekPicker', primitive: weekPickerPrimitive, model: weekPickerModel },
  { name: 'DatePicker', primitive: datePickerPrimitive, model: pickerModel },
  {
    name: 'CalendarHeatmap',
    primitive: calendarHeatmapPrimitive,
    model: (state: unknown, options: unknown) => ({
      today: calendarHeatmapModel(state, options).range?.end ?? null,
    }),
  },
])('$name updates at midnight and the next midnight of a 23-hour day', ({ primitive, model }) => {
  const instance = create(primitive)
  let today: string | null = null
  instance.own(
    instance.watch((tracker) => {
      const view = instance.view(tracker)
      today = model(view.state, view.options).today
    }),
  )
  expect(today).toBeNull()
  instance.hydrated()
  expect(today).toBe('2026-03-07')
  vi.advanceTimersByTime(1000)
  expect(today).toBe('2026-03-08')
  vi.advanceTimersByTime(23 * 3600000 - 1)
  expect(today).toBe('2026-03-08')
  vi.advanceTimersByTime(1)
  expect(today).toBe('2026-03-09')
  instance.destroy()
  expect(vi.getTimerCount()).toBe(0)
})

it('reschedules after a zone change and stops for an explicit date', () => {
  const instance = create(datePickerPrimitive)
  const today = () => pickerModel(instance.state, instance.options).today
  instance.hydrated()
  expect(today()).toBe('2026-03-07')
  instance.update({ timeZone: 'Asia/Kathmandu' })
  expect(today()).toBe('2026-03-08')
  vi.advanceTimersByTime(1000)
  expect(vi.getTimerCount()).toBe(1)
  vi.advanceTimersByTime(13.25 * 3600000)
  expect(today()).toBe('2026-03-09')
  instance.update({ today: '2021-12-01', timeZone: zone })
  expect(vi.getTimerCount()).toBe(0)
  vi.advanceTimersByTime(24 * 3600000)
  expect(today()).toBe('2021-12-01')
  instance.update({ timeZone: zone })
  expect(today()).toBe('2026-03-09')
  expect(vi.getTimerCount()).toBe(1)
})

it('does not read the clock before hydration or for an explicit date', () => {
  const instance = create(datePickerPrimitive)
  const read = vi.spyOn(Date, 'now')
  const today = () => pickerModel(instance.state, instance.options).today
  expect(today()).toBeNull()
  instance.update({ today: '2021-12-01' })
  instance.hydrated()
  expect(today()).toBe('2021-12-01')
  expect(read).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})

it('does not subscribe to visibility changes on the server or with an explicit date', () => {
  const listen = vi.spyOn(document, 'addEventListener')
  const server = createInstance(datePickerPrimitive, {
    host: { env: 'server' },
    options: { timeZone: zone },
  })
  instances.push(server)
  void server.api
  expect(pickerModel(server.state, server.options).today).toBeNull()
  const instance = create(datePickerPrimitive, { today: '2021-12-01' })
  instance.hydrated()
  expect(listen.mock.calls.filter(([name]) => name === 'visibilitychange')).toHaveLength(0)
  expect(vi.getTimerCount()).toBe(0)
  instance.update({ timeZone: zone })
  expect(listen.mock.calls.filter(([name]) => name === 'visibilitychange')).toHaveLength(1)
})

it('invalidates a cached day after the system clock moves backwards across midnight', () => {
  vi.setSystemTime(new Date('2026-03-08T05:10:00Z'))
  const instance = create(datePickerPrimitive)
  instance.hydrated()
  const today = () => pickerModel(instance.state, instance.options).today
  expect(today()).toBe('2026-03-08')
  vi.setSystemTime(new Date('2026-03-08T04:30:00Z'))
  expect(today()).toBe('2026-03-07')
})

it('refreshes on return to the host document and schedules the new midnight', () => {
  vi.setSystemTime(new Date('2026-03-07T20:00:00Z'))
  const doc = document.implementation.createHTMLDocument()
  const hidden = vi.spyOn(doc, 'hidden', 'get').mockReturnValue(true)
  const resume = () => doc.dispatchEvent(new Event('visibilitychange'))
  const instance = createInstance(datePickerPrimitive, {
    host: { env: 'browser', document: doc },
    options: { timeZone: zone },
  })
  instances.push(instance)
  instance.keep()
  void instance.api
  instance.hydrated()
  let today: string | null = null
  instance.own(
    instance.watch((tracker) => {
      const { state, options } = instance.view(tracker)
      today = pickerModel(state, options).today
    }),
  )
  expect(today).toBe('2026-03-07')
  vi.setSystemTime(new Date('2026-03-10T03:59:58Z'))
  resume()
  expect(today).toBe('2026-03-07')
  hidden.mockReturnValue(false)
  resume()
  expect(today).toBe('2026-03-09')
  expect(vi.getTimerCount()).toBe(1)
  vi.advanceTimersByTime(1999)
  expect(today).toBe('2026-03-09')
  vi.advanceTimersByTime(1)
  expect(today).toBe('2026-03-10')
  instance.destroy()
  hidden.mockClear()
  resume()
  expect(hidden).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})

it('shares one timer between APIs through a remount and a 25-hour day', () => {
  vi.setSystemTime(new Date('2026-11-01T04:00:00Z'))
  const instance = create(datePickerPrimitive)
  const today = () => pickerModel(instance.state, instance.options).today
  instance.hydrated()
  instance.as('agent')
  expect(vi.getTimerCount()).toBe(1)
  instance.destroy()
  expect(vi.getTimerCount()).toBe(0)
  instance.keep()
  instance.as('agent')
  expect(vi.getTimerCount()).toBe(1)
  vi.advanceTimersByTime(25 * 3600000 - 1)
  expect(today()).toBe('2026-11-01')
  vi.advanceTimersByTime(1)
  expect(today()).toBe('2026-11-02')
})

it('moves the today marker on mounted cells without user interaction', () => {
  const instance = createInstance(calendarPrimitive, {
    host: { env: 'browser' },
    options: { timeZone: zone, defaultValue: '2026-03-10' },
  })
  instances.push(instance)
  instance.keep()
  const root = document.createElement('div')
  root.setAttribute('aria-label', 'Calendar')
  document.body.append(root)
  instance.own(() => root.remove())
  instance.own(bindPart(instance, 'root', root))
  instance.hydrated()
  const cell = (date: string) => {
    const part = mount(instance, 'cell', {
      props: { key: date, date, gridUnit: 'day', gridMonth: '2026-03' },
      container: () => root,
    })
    instance.own(part.unmount)
    return part.element
  }
  const first = cell('2026-03-07')
  const second = cell('2026-03-08')
  expect(first.hasAttribute('data-today')).toBe(true)
  expect(second.hasAttribute('data-today')).toBe(false)
  vi.advanceTimersByTime(1000)
  expect(first.hasAttribute('data-today')).toBe(false)
  expect(second.hasAttribute('data-today')).toBe(true)
})
