import { describe, expect, it } from 'vitest'
import { getAnglePositions, getAngleSliderKeyDownValue, snapAngle } from '../src/angle-slider'

describe('fine angle steps', () => {
  it('breaks decimal ties clockwise without moving earlier angles forward', () => {
    expect(snapAngle(0.35, 0.1)).toBe(0.4)
    expect(snapAngle(0.3499999, 0.1)).toBe(0.3)
    expect(snapAngle(359.95, 0.1)).toBe(0)
  })

  it.each([1e-14, 1e-101, Number.MIN_VALUE])('keeps the first step of %s degrees', (step) => {
    const { last } = getAnglePositions(step)
    expect(last).toBeLessThan(360)
    expect(last).toBeGreaterThan(359)
    expect(snapAngle(0, step)).toBe(0)
    expect(snapAngle(step, step)).toBe(step)
    const options = { value: 0, step, largeStep: 15, shiftKey: false }
    expect(getAngleSliderKeyDownValue({ ...options, key: 'ArrowRight' })).toBe(step)
    expect(getAngleSliderKeyDownValue({ ...options, key: 'ArrowLeft' })).toBe(last)
    expect(getAngleSliderKeyDownValue({ ...options, key: 'End' })).toBe(last)
    expect(getAngleSliderKeyDownValue({ ...options, value: last, key: 'ArrowRight' })).toBe(0)
    expect(getAngleSliderKeyDownValue({ ...options, value: 30, key: 'PageDown' })).toBe(15)
  })
})
