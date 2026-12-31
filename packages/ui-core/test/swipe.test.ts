import { describe, expect, it } from 'vitest'
import {
  applyDirectionalDamping,
  canSwipeFromScrollEdge,
  getCandidateSwipeDirection,
  getDisplacement,
  getSwipeAllowance,
  getSwipeAxisLock,
  getSwipeProgress,
  getSwipeReleaseVelocity,
  getValidTimeStamp,
  hasPrimaryMouseButton,
  pickDismissDirection,
  recordDragSample,
  updateSwipeCancelBaseline,
} from '../src/swipe'

const scroller = (scrollTop: number) => ({
  scrollTop,
  scrollLeft: 0,
  scrollHeight: 300,
  clientHeight: 100,
  scrollWidth: 100,
  clientWidth: 100,
})

describe('swipe', () => {
  it.each([
    { direction: 'up', expected: -5 },
    { direction: 'down', expected: 5 },
    { direction: 'left', expected: -3 },
    { direction: 'right', expected: 3 },
  ] as const)('measures the displacement toward $direction', ({ direction, expected }) => {
    expect(getDisplacement(direction, 3, 5)).toBe(expected)
  })

  it('accepts only positive finite timestamps', () => {
    expect(getValidTimeStamp(12)).toBe(12)
    expect(getValidTimeStamp(0)).toBe(null)
    expect(getValidTimeStamp(Number.NaN)).toBe(null)
    expect(getValidTimeStamp(Number.POSITIVE_INFINITY)).toBe(null)
  })

  it('tells the primary button from the others', () => {
    expect(hasPrimaryMouseButton(1)).toBe(true)
    expect(hasPrimaryMouseButton(3)).toBe(true)
    expect(hasPrimaryMouseButton(2)).toBe(false)
    expect(hasPrimaryMouseButton(0)).toBe(false)
  })

  describe('applyDirectionalDamping', () => {
    it('keeps the allowed direction and damps the opposite one', () => {
      const allowance = getSwipeAllowance(['down'])
      expect(applyDirectionalDamping(0, 100, allowance)).toEqual({ x: 0, y: 100 })
      expect(applyDirectionalDamping(0, -100, allowance)).toEqual({ x: 0, y: -10 })
    })

    it('damps an axis the swipe does not use', () => {
      const allowance = getSwipeAllowance(['down'])
      expect(applyDirectionalDamping(-49, 0, allowance).x).toBe(-7)
    })

    it('never amplifies a fractional movement on a blocked axis or direction', () => {
      const allowance = getSwipeAllowance(['down'])
      expect(applyDirectionalDamping(0.25, -0.5, allowance)).toEqual({ x: 0.25, y: -0.5 })
    })

    it('keeps both ways of an axis allowed in both', () => {
      const allowance = getSwipeAllowance(['down', 'up'])
      expect(applyDirectionalDamping(0, -100, allowance).y).toBe(-100)
    })
  })

  describe('canSwipeFromScrollEdge', () => {
    it.each([
      { position: 0.4, delta: 10, expected: true },
      { position: 199.6, delta: -10, expected: true },
      { position: 1, delta: 10, expected: false },
      { position: 199, delta: -10, expected: false },
    ])(
      'tolerates less than one pixel at either edge ($position)',
      ({ position, delta, expected }) => {
        const box = { ...scroller(position), scrollLeft: position, scrollWidth: 300 }
        const all = getSwipeAllowance(['down', 'up', 'left', 'right'])
        expect(canSwipeFromScrollEdge(box, 0, delta, all)).toBe(expected)
        expect(canSwipeFromScrollEdge(box, delta, 0, all)).toBe(expected)
      },
    )

    it('allows a downward swipe at the top and an upward one at the bottom', () => {
      const both = getSwipeAllowance(['down', 'up'])
      expect(canSwipeFromScrollEdge(scroller(0), 0, 10, both)).toBe(true)
      expect(canSwipeFromScrollEdge(scroller(50), 0, 10, both)).toBe(false)
      expect(canSwipeFromScrollEdge(scroller(200), 0, -10, both)).toBe(true)
      expect(canSwipeFromScrollEdge(scroller(50), 0, -10, both)).toBe(false)
    })

    it.each([
      { scrollLeft: 0, scrollTop: 50, x: 30, y: 1, expected: true },
      { scrollLeft: 50, scrollTop: 0, x: 30, y: 1, expected: false },
      { scrollLeft: 0, scrollTop: 50, x: 1, y: 30, expected: false },
      { scrollLeft: 50, scrollTop: 0, x: 1, y: 30, expected: true },
      { scrollLeft: 0, scrollTop: 50, x: 10, y: 10, expected: true },
      { scrollLeft: 50, scrollTop: 0, x: 10, y: 10, expected: false },
    ])(
      'checks the dominant axis for ($x, $y) at ($scrollLeft, $scrollTop)',
      ({ scrollLeft, scrollTop, x, y, expected }) => {
        const scroll = { ...scroller(scrollTop), scrollLeft, scrollWidth: 300 }
        expect(canSwipeFromScrollEdge(scroll, x, y, getSwipeAllowance(['right', 'down']))).toBe(
          expected,
        )
      },
    )

    it('checks the dominant axis at the leftward and upward swipe edges', () => {
      const allowance = getSwipeAllowance(['left', 'up'])
      const scroll = { ...scroller(50), scrollLeft: 200, scrollWidth: 300 }
      expect(canSwipeFromScrollEdge(scroll, -30, -1, allowance)).toBe(true)
      expect(canSwipeFromScrollEdge(scroll, -1, -30, allowance)).toBe(false)
      expect(canSwipeFromScrollEdge(scroll, -10, -10, allowance)).toBe(true)
    })

    it('uses the only enabled axis even when movement across it is larger', () => {
      const scroll = { ...scroller(0), scrollLeft: 0, scrollWidth: 300 }
      expect(canSwipeFromScrollEdge(scroll, 30, 1, getSwipeAllowance(['down']))).toBe(true)
      expect(canSwipeFromScrollEdge(scroll, 1, 30, getSwipeAllowance(['right']))).toBe(true)
      expect(canSwipeFromScrollEdge(scroll, 30, 0, getSwipeAllowance(['down']))).toBe(null)
      expect(canSwipeFromScrollEdge(scroll, 0, 30, getSwipeAllowance(['right']))).toBe(null)
    })

    it('refuses a disallowed dominant direction despite eligible movement on the other axis', () => {
      const allowance = getSwipeAllowance(['right', 'down'])
      expect(canSwipeFromScrollEdge(scroller(0), -30, 1, allowance)).toBe(false)
      expect(canSwipeFromScrollEdge(scroller(0), 1, -30, allowance)).toBe(false)
      expect(canSwipeFromScrollEdge(scroller(0), 0, 0, allowance)).toBe(null)
    })

    it('refuses a direction that is not allowed', () => {
      expect(canSwipeFromScrollEdge(scroller(0), 0, 10, getSwipeAllowance(['up']))).toBe(false)
    })

    it('has no answer without movement', () => {
      expect(canSwipeFromScrollEdge(scroller(0), 0, 0, getSwipeAllowance(['down']))).toBe(null)
    })
  })

  describe('release velocity', () => {
    it('keeps the last moving sample when a stationary move precedes the release', () => {
      const state = {
        lastSample: null as { x: number; y: number; time: number } | null,
        hasStationarySample: false,
        velocity: { x: 0, y: 0 },
      }
      recordDragSample(state, { x: 0, y: 0 }, 100)
      recordDragSample(state, { x: 0, y: 40 }, 120)
      expect(state.velocity).toEqual({ x: 0, y: 2 })

      recordDragSample(state, { x: 0, y: 40.2 }, 130)
      expect(state.velocity).toEqual({ x: 0, y: 2 })
      expect(state.lastSample).toEqual({ x: 0, y: 40, time: 120 })

      recordDragSample(state, { x: 0, y: 40.4 }, 140)
      expect(state.velocity.y).toBeCloseTo(0.02)
    })

    it('ignores a sample without a usable timestamp', () => {
      const state = { lastSample: null, hasStationarySample: false, velocity: { x: 0, y: 0 } }
      recordDragSample(state, { x: 1, y: 1 }, null)
      expect(state.lastSample).toBe(null)
    })

    it.each([90, 100])('ignores a sample whose time does not advance (%i)', (time) => {
      const state = {
        lastSample: { x: 10, y: 0, time: 100 },
        hasStationarySample: false,
        velocity: { x: 1, y: 0 },
      }
      recordDragSample(state, { x: 200, y: 0 }, time)
      recordDragSample(state, { x: 20, y: 0 }, 110)
      expect(state.velocity).toEqual({ x: 1, y: 0 })
    })

    it.each([
      { x: 20, y: 40, vx: 0, vy: 1 },
      { x: 40, y: 20, vx: 1, vy: 0 },
      { x: 20, y: 20, vx: 2, vy: 2 },
    ])('uses both axes of the last moving interval at ($x, $y)', ({ x, y, vx, vy }) => {
      const result = getSwipeReleaseVelocity({
        startTime: 50,
        endTime: 120,
        deltaX: x,
        deltaY: y,
        dragOffset: { x, y },
        lastSample: { x: 20, y: 20, time: 100 },
        lastVelocity: { x: 2, y: 2 },
      })
      expect(result.releaseVelocityX).toBe(vx)
      expect(result.releaseVelocityY).toBe(vy)
    })

    it('averages over the gesture and reads the release from the last sample', () => {
      const result = getSwipeReleaseVelocity({
        startTime: 100,
        endTime: 300,
        deltaX: 0,
        deltaY: 100,
        dragOffset: { x: 0, y: 100 },
        lastSample: { x: 0, y: 80, time: 290 },
        lastVelocity: { x: 0, y: 1 },
      })
      expect(result.velocityY).toBe(0.5)
      expect(result.releaseVelocityY).toBe(2)
    })

    it('expires the release velocity when the last sample is stale', () => {
      const result = getSwipeReleaseVelocity({
        startTime: 100,
        endTime: 500,
        deltaX: 0,
        deltaY: 100,
        dragOffset: { x: 0, y: 100 },
        lastSample: { x: 0, y: 80, time: 200 },
        lastVelocity: { x: 0, y: 1 },
      })
      expect(result.releaseVelocityX).toBe(0)
      expect(result.releaseVelocityY).toBe(0)
    })

    it('has no average velocity without a duration', () => {
      const result = getSwipeReleaseVelocity({
        startTime: null,
        endTime: 500,
        deltaX: 10,
        deltaY: 10,
        dragOffset: { x: 10, y: 10 },
        lastSample: null,
        lastVelocity: { x: 0, y: 0 },
      })
      expect(result.velocityX).toBe(0)
      expect(result.velocityY).toBe(0)
    })

    it('floors a very short duration at 50ms', () => {
      const result = getSwipeReleaseVelocity({
        startTime: 100,
        endTime: 110,
        deltaX: 0,
        deltaY: 100,
        dragOffset: { x: 0, y: 100 },
        lastSample: null,
        lastVelocity: { x: 0, y: 0 },
      })
      expect(result.velocityY).toBe(2)
    })
  })

  describe('getSwipeProgress', () => {
    it('is the fraction of the size covered along the direction', () => {
      expect(getSwipeProgress('down', 0, 50, { width: 200, height: 200 }, 1)).toBe(0.25)
      expect(getSwipeProgress('right', 100, 0, { width: 200, height: 400 }, 1)).toBe(0.5)
    })

    it('accounts for the scale of the element', () => {
      expect(getSwipeProgress('down', 0, 50, { width: 200, height: 200 }, 0.5)).toBe(0.5)
    })

    it('is 0 without a direction, a size or a forward drag', () => {
      expect(getSwipeProgress(undefined, 0, 50, { width: 200, height: 200 }, 1)).toBe(0)
      expect(getSwipeProgress('down', 0, 50, { width: 200, height: 0 }, 1)).toBe(0)
      expect(getSwipeProgress('down', 0, -50, { width: 200, height: 200 }, 1)).toBe(0)
    })

    it('treats a zero scale as 1', () => {
      expect(getSwipeProgress('down', 0, 50, { width: 200, height: 200 }, 0)).toBe(0.25)
    })
  })

  it('picks the first direction that passed the threshold', () => {
    expect(pickDismissDirection(['down', 'up'], 0, 50, 40)).toBe('down')
    expect(pickDismissDirection(['down', 'up'], 0, -50, 40)).toBe('up')
    expect(pickDismissDirection(['down', 'up'], 0, 40, 40)).toBe(undefined)
  })

  it('reads the intended direction from the dominant axis', () => {
    expect(getCandidateSwipeDirection(10, 3)).toBe('right')
    expect(getCandidateSwipeDirection(-10, 3)).toBe('left')
    expect(getCandidateSwipeDirection(3, 10)).toBe('down')
    expect(getCandidateSwipeDirection(3, -10)).toBe('up')
    expect(getCandidateSwipeDirection(5, 5)).toBe('right')
  })

  it.each([
    { along: 5, across: 0, axis: null },
    { along: 6, across: 0, axis: 'along' },
    { along: -9, across: 6, axis: 'along' },
    { along: 8, across: 6, axis: null },
    { along: 10, across: -10, axis: null },
    { along: 3, across: -6, axis: 'across' },
  ] as const)('gives a drag of $along and $across to $axis', ({ along, across, axis }) => {
    expect(getSwipeAxisLock(along, across)).toBe(axis)
  })

  it('moves the cancel baseline along with a reversing pointer', () => {
    const baseline = { x: 0, y: 0 }
    expect(updateSwipeCancelBaseline(baseline, { x: 0, y: 50 }, { x: 0, y: 5 })).toEqual(baseline)
    expect(updateSwipeCancelBaseline({ x: 0, y: 100 }, { x: 0, y: 80 }, { x: 0, y: -5 })).toEqual({
      x: 0,
      y: 100,
    })
    expect(updateSwipeCancelBaseline({ x: 0, y: 100 }, { x: 0, y: 120 }, { x: 0, y: -5 })).toEqual({
      x: 0,
      y: 120,
    })
    expect(updateSwipeCancelBaseline({ x: 50, y: 0 }, { x: 40, y: 0 }, { x: 5, y: 0 })).toEqual({
      x: 40,
      y: 0,
    })
  })
})
