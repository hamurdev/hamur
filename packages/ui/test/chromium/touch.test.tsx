import { afterEach, expect, it } from 'vitest'
import { DateTimeField, DateTimeFieldInput } from '../../react/date-time-field.tsx'
import { Slider } from '../../react/slider.tsx'
import { TimeField, TimeFieldInput } from '../../react/time-field.tsx'
import { slot } from '../react/parts.tsx'
import { cleanup, render } from '../react/render.tsx'

afterEach(cleanup)

it('leaves cross-axis scrolling and pinch zoom available on slider tracks', async () => {
  await render(<Slider defaultValue={75} aria-label="Volume" />)
  const control = slot('slider-track')!.parentElement!
  expect(getComputedStyle(control).touchAction).toBe('pan-y pinch-zoom')
})

it('keeps the minute target clear of the day period in a narrow font', async () => {
  await render(
    <div style={{ fontFamily: 'Arial, sans-serif', width: 358 }}>
      <TimeField defaultValue="14:30" hourCycle={12} locale="en-US" aria-label="Start">
        <TimeFieldInput />
      </TimeField>
      <DateTimeField
        defaultValue="2026-11-07T14:30"
        hourCycle={12}
        locale="en-US"
        aria-label="End"
      >
        <DateTimeFieldInput />
      </DateTimeField>
    </div>,
  )
  for (const name of ['time-field', 'date-time-field']) {
    const field = slot(name)!
    const minute = field.querySelector('[data-type="minute"]')!.getBoundingClientRect()
    const period = field.querySelector('[data-type="dayPeriod"]')!.getBoundingClientRect()
    expect(period.left - (minute.left + minute.width / 2)).toBeGreaterThanOrEqual(12)
  }
})
