// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reset as resetWarnings } from '@hamur/ui-utils/warn'
import { DEFAULT_SCHEDULER_LABELS, resolveSchedulerModel } from '@hamur/ui-core'
import type { DateString, SchedulerEvent, SchedulerModelInput } from '@hamur/ui-core'
import { SchedulerController } from '../src/scheduler'
import type { SchedulerControllerParams } from '../src/scheduler'

/**
 * Scheduler without a framework: the test registers plain elements as the Grid and its Slots,
 * hands the Grid's events to the controller's `handle*` methods, and reads the requests the
 * controller makes through its params.
 */

const STANDUP: SchedulerEvent = {
  id: 'standup',
  title: 'Standup',
  start: '2026-11-10T09:30',
  end: '2026-11-10T10:00',
}

function makeModel(input: Partial<SchedulerModelInput>) {
  return resolveSchedulerModel({
    view: 'day',
    date: '2026-11-10' as DateString,
    events: [STANDUP],
    value: null,
    slotDuration: 30,
    snapDuration: 15,
    largeStep: 60,
    defaultEventDuration: 60,
    minTime: '09:00',
    maxTime: '11:00',
    agendaDays: 7,
    fixedWeeks: false,
    locale: 'en-US',
    rtl: false,
    today: '2026-11-10' as DateString,
    now: '2026-11-10T09:10',
    readOnly: false,
    disabled: false,
    labels: DEFAULT_SCHEDULER_LABELS,
    ...input,
  })
}

function setup(input: Partial<SchedulerModelInput> = {}) {
  const params: SchedulerControllerParams = {
    model: makeModel(input),
    todayProp: true,
    nowProp: true,
    timeZone: undefined,
    scrollToTime: undefined,
    longPressDelay: 250,
    setDate: vi.fn(),
    setView: vi.fn(),
    setValue: vi.fn(),
    onEventChange: vi.fn(),
  }
  const controller = new SchedulerController(() => params)
  const root = document.createElement('div')
  const grid = document.createElement('div')
  grid.setAttribute('aria-label', 'Calendar')
  root.append(grid)
  document.body.append(root)
  controller.registerGrid(grid)
  const slots = new Map<string, HTMLElement>()
  for (const row of ['09:00', '09:30', '10:00', '10:30']) {
    const slot = document.createElement('div')
    const start = `2026-11-10T${row}`
    slot.tabIndex = -1
    grid.append(slot)
    controller.registerSlot(start, slot)
    slots.set(start, slot)
  }
  grid.addEventListener('keydown', (event) => controller.handleKeyDown(event))
  grid.addEventListener('focusin', (event) => controller.handleFocusIn(event))
  grid.addEventListener('focusout', (event) => controller.handleFocusOut(event))
  controller.mount(root)
  function moveHandle() {
    const handle = document.createElement('button')
    grid.append(handle)
    controller.registerHandle(handle, () => ({
      event: STANDUP,
      segment: params.model.segments[0],
      handle: 'move',
    }))
    return handle
  }
  return { controller, params, slots, root, grid, moveHandle }
}

let warnSpy: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  resetWarnings()
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  warnSpy.mockRestore()
  document.body.innerHTML = ''
})

describe('SchedulerController', () => {
  it('aligns a time slot below percentage scroll padding and the grid border', () => {
    const { controller, slots, grid } = setup()
    grid.style.overflowY = 'auto'
    grid.style.scrollPaddingTop = '25%'
    Object.defineProperties(grid, {
      clientHeight: { value: 200 },
      clientTop: { value: 2 },
      scrollTop: { value: 0, writable: true },
    })
    const slot = slots.get('2026-11-10T10:00')!
    grid.getBoundingClientRect = () => new DOMRect(0, 0, 100, 204)
    slot.getBoundingClientRect = () => new DOMRect(0, 152, 100, 30)
    expect(grid.scrollTop).toBe(0)
    controller.scrollToTime('10:00')
    expect(grid.scrollTop).toBe(100)
    controller.dispose()
  })

  it.skipIf(/jsdom/.test(navigator.userAgent)).each(['shadow', 'slot'])(
    'aligns the time slot in its rendered scroll container (%s)',
    (kind) => {
      const { controller, slots, grid, root } = setup()
      const host = document.createElement('div')
      const shadow = host.attachShadow({ mode: 'open' })
      const viewport = document.createElement('div')
      viewport.style.cssText =
        'height: 200px; overflow-y: auto; scroll-padding-top: 25%; border: 2px solid'
      root.style.cssText = 'height: 100px; overflow-y: auto'
      if (kind === 'slot') {
        root.append(host)
        host.append(grid)
        shadow.append(viewport)
        viewport.append(document.createElement('slot'))
      } else {
        root.append(viewport)
        viewport.append(host)
        shadow.append(grid)
      }
      for (const slot of slots.values()) slot.style.height = '150px'
      const target = slots.get('2026-11-10T10:00')!
      target.style.scrollMarginTop = '8px'
      expect(viewport.scrollTop).toBe(0)
      controller.scrollToTime('10:00')
      expect(viewport.scrollTop).toBe(242)
      expect(root.scrollTop).toBe(0)
      controller.dispose()
    },
  )

  it('asks for the next and the previous day with the buttons’ reasons', () => {
    const { controller, params } = setup()

    controller.navigate(1, undefined)
    controller.navigate(-1, undefined)
    controller.goToToday(undefined)

    const calls = vi.mocked(params.setDate).mock.calls
    expect(calls.map(([date, details]) => [date, details.reason])).toEqual([
      ['2026-11-11', 'next-press'],
      ['2026-11-09', 'previous-press'],
      ['2026-11-10', 'today-press'],
    ])
    controller.dispose()
  })

  it('refuses the buttons while disabled and keeps the actions', () => {
    const { controller, params } = setup({ disabled: true })

    controller.navigate(1, undefined)
    controller.actions.next()

    const calls = vi.mocked(params.setDate).mock.calls
    expect(calls.map(([, details]) => details.reason)).toEqual(['imperative-action'])
    controller.dispose()
  })

  it('scrolls to the full hour of a supplied now with an extended year', () => {
    const { controller, root } = setup({ now: '10000-01-01T10:15' })
    controller.dispose()
    const scroll = vi.spyOn(controller, 'scrollToTime')
    controller.mount(root)
    expect(scroll).toHaveBeenCalledWith('10:00')
    controller.dispose()
  })

  it('moves focus between slots with the arrow keys', () => {
    const { controller, slots } = setup()
    slots.get('2026-11-10T09:00')!.focus()

    slots
      .get('2026-11-10T09:00')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))

    expect(document.activeElement).toBe(slots.get('2026-11-10T09:30'))
    controller.dispose()
  })

  it('keeps disabled event ids distinct even when an id contains a separator', async () => {
    const { controller } = setup()
    try {
      const first = controller.setEventDisabled('a\0b', true)
      await Promise.resolve()
      expect(controller.getSnapshot().interaction.disabledEvents).toEqual(new Set(['a\0b']))
      first()
      controller.setEventDisabled('a', true)
      controller.setEventDisabled('b', true)
      await Promise.resolve()
      expect(controller.getSnapshot().interaction.disabledEvents).toEqual(new Set(['a', 'b']))
    } finally {
      controller.dispose()
    }
  })

  it('clips keyboard previews and commits to the partial final slot', () => {
    const { controller, params, slots } = setup({ maxTime: '10:45' })
    try {
      const slot = slots.get('2026-11-10T10:00')!
      slot.focus()
      slot.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', shiftKey: true, bubbles: true }),
      )
      const range = { start: '2026-11-10T10:00', end: '2026-11-10T10:45' }
      expect(controller.getSnapshot().interaction.preview?.range).toEqual(range)
      slots
        .get('2026-11-10T10:30')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      expect(params.setValue).toHaveBeenCalledWith(range, expect.anything())
    } finally {
      controller.dispose()
    }
  })

  it('discards the keyboard preview when selecting a different slot with the pointer', () => {
    const { controller, slots, grid, params } = setup()
    try {
      grid.addEventListener('pointerdown', (event) => controller.handlePointerDown(event))
      const first = slots.get('2026-11-10T09:00')!
      first.focus()
      first.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', shiftKey: true, bubbles: true }),
      )
      expect(controller.getSnapshot().interaction.preview?.kind).toBe('select')
      const next = slots.get('2026-11-10T10:00')!
      next.focus()
      next.dispatchEvent(
        new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, pointerType: 'mouse' }),
      )
      next.dispatchEvent(
        new PointerEvent('pointerup', { bubbles: true, pointerId: 1, pointerType: 'mouse' }),
      )
      expect(params.setValue).toHaveBeenCalledTimes(1)
      expect(controller.getSnapshot().interaction.preview).toBeNull()
      next.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      expect(params.setValue).toHaveBeenLastCalledWith(
        { start: '2026-11-10T10:00', end: '2026-11-10T11:00' },
        expect.anything(),
      )
    } finally {
      controller.dispose()
    }
  })

  it('does not place a grabbed event on an interactive child of a slot', () => {
    const { controller, grid, params, slots, moveHandle } = setup()
    try {
      grid.addEventListener('click', (event) => controller.handleClick(event))
      const handle = moveHandle()
      const button = document.createElement('button')
      const slot = slots.get('2026-11-10T10:00')!
      slot.append(button)
      const action = vi.fn()
      button.addEventListener('click', action)
      handle.click()
      button.click()
      expect(action).toHaveBeenCalledOnce()
      expect(params.onEventChange).not.toHaveBeenCalled()
      slot.click()
      expect(params.onEventChange).toHaveBeenCalledOnce()
    } finally {
      controller.dispose()
    }
  })

  it('keeps focus on a new choice while a page change is pending', () => {
    const { controller, slots, params, grid } = setup()
    try {
      const first = slots.get('2026-11-10T09:00')!
      first.focus()
      first.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true }))
      expect(params.setDate).toHaveBeenCalledOnce()
      const chosen = slots.get('2026-11-10T10:00')!
      chosen.focus()
      const next = document.createElement('div')
      next.tabIndex = -1
      grid.append(next)
      params.model = makeModel({ date: '2026-11-11' })
      controller.registerSlot('2026-11-11T09:00', next)
      controller.sync()
      expect(document.activeElement).toBe(chosen)
    } finally {
      controller.dispose()
    }
  })

  it('drops the pending step announcement when the application cancels a move', () => {
    vi.useFakeTimers()
    const { controller, params, moveHandle } = setup()
    try {
      const status = document.createElement('div')
      controller.setStatusElement(status)
      const handle = moveHandle()
      vi.mocked(params.onEventChange).mockImplementation((_, details) => details.cancel())
      handle.focus()
      for (const key of ['Enter', 'ArrowDown', 'Enter']) {
        handle.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
      }
      expect(params.onEventChange).toHaveBeenCalledOnce()
      const text = status.textContent
      expect(text).toContain('picked up')
      vi.advanceTimersByTime(350)
      expect(status.textContent).toBe(text)
    } finally {
      controller.dispose()
      vi.useRealTimers()
    }
  })

  it('clears the keyboard preview immediately when the committed value is already null', () => {
    const { controller, params, slots } = setup()
    try {
      const slot = slots.get('2026-11-10T09:00')!
      slot.focus()
      slot.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', shiftKey: true, bubbles: true }),
      )
      expect(controller.getSnapshot().interaction.preview?.kind).toBe('select')
      expect(params.setValue).not.toHaveBeenCalled()

      const listener = vi.fn()
      const unsubscribe = controller.subscribe(listener)
      controller.actions.clearSelection()

      expect(controller.getSnapshot().interaction.preview).toBeNull()
      expect(listener).toHaveBeenCalledTimes(1)
      expect(params.setValue).toHaveBeenCalledWith(
        null,
        expect.objectContaining({ reason: 'imperative-action' }),
      )

      controller.actions.clearSelection()
      expect(listener).toHaveBeenCalledTimes(1)
      expect(params.setValue).toHaveBeenCalledTimes(2)
      unsubscribe()
    } finally {
      controller.dispose()
    }
  })

  it('requests a move through actionsRef and leaves the events untouched', () => {
    const { controller, params } = setup()

    controller.actions.moveEvent('standup', '2026-11-10T10:00', '2026-11-10T10:30')

    const [change, details] = vi.mocked(params.onEventChange).mock.calls[0]
    expect(change).toEqual(
      expect.objectContaining({
        id: 'standup',
        start: '2026-11-10T10:00',
        end: '2026-11-10T10:30',
        previous: { start: STANDUP.start, end: STANDUP.end },
      }),
    )
    expect(details.reason).toBe('imperative-action')
    expect(params.model.events[0]).toBe(STANDUP)
    controller.dispose()
  })

  it('warns once per Root for duplicate ids', () => {
    const { controller } = setup({ events: [STANDUP, { ...STANDUP }] })

    controller.sync()
    controller.sync()

    const messages = warnSpy.mock.calls.map((call) => String(call[0]))
    expect(messages.filter((message) => /Base UI:.*\bid\b/.test(message))).toHaveLength(1)
    controller.dispose()
  })

  describe('wall clock', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-11-10T23:59:30Z'))
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('updates both date and time immediately when the page becomes visible', () => {
      const { controller, params, root } = setup()
      Object.assign(params, { nowProp: false, todayProp: false, timeZone: 'UTC' })
      controller.mount(root)
      try {
        expect(controller.getSnapshot().today).toBe('2026-11-10')
        vi.setSystemTime(new Date('2026-11-11T08:03:00Z'))
        document.dispatchEvent(new Event('visibilitychange'))
        expect(controller.getSnapshot()).toMatchObject({
          today: '2026-11-11',
          now: '2026-11-11T08:03',
        })
      } finally {
        controller.dispose()
      }
    })

    it('keeps the automatic day current when only now is supplied', () => {
      const { controller, params, root } = setup()
      Object.assign(params, { todayProp: false, timeZone: 'UTC' })
      controller.mount(root)
      try {
        expect(controller.getSnapshot().today).toBe('2026-11-10')
        vi.advanceTimersByTime(30_000)
        expect(controller.getSnapshot()).toMatchObject({ today: '2026-11-11', now: null })
      } finally {
        controller.dispose()
      }
      expect(vi.getTimerCount()).toBe(0)
    })

    it('reflects a changed zone and clock overrides on sync', () => {
      const { controller, params } = setup()
      try {
        Object.assign(params, { todayProp: false, nowProp: false, timeZone: 'UTC' })
        controller.sync()
        expect(controller.getSnapshot().today).toBe('2026-11-10')
        params.timeZone = 'Asia/Tokyo'
        controller.sync()
        expect(controller.getSnapshot()).toMatchObject({
          today: '2026-11-11',
          now: '2026-11-11T08:59',
        })
        params.nowProp = true
        params.todayProp = true
        controller.sync()
        expect(vi.getTimerCount()).toBe(0)
      } finally {
        controller.dispose()
      }
    })
  })
})
