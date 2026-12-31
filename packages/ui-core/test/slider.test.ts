import { describe, expect, it } from 'vitest'
import {
  getSliderKeyDownValue,
  getSliderRootStyle,
  getSliderValues,
  resolveThumbCollision,
} from '../src/slider'

describe('getSliderKeyDownValue', () => {
  const tiny = { min: 0, values: [0, 2e-101], step: 1e-101, steps: 1, expected: 1e-101 }
  it.each([
    { key: 'End', index: 0, ...tiny },
    { key: 'Home', index: 1, ...tiny },
    { key: 'ArrowRight', index: 0, ...tiny },
    { key: 'End', index: 0, min: 0.05, values: [0.05, 0.75], step: 0.1, steps: 3, expected: 0.45 },
    { key: 'Home', index: 1, min: 0, values: [0.15, 0.9], step: 0.1, steps: 3, expected: 0.45 },
    { key: 'Home', index: 1, min: 0, values: [0.1, 0.9], step: 0.1, steps: 0.5, expected: 0.15 },
  ])(
    '$key moves to $expected with a gap of $steps steps',
    ({ key, index, min, values, step, steps, expected }) => {
      expect(
        getSliderKeyDownValue({
          key,
          index,
          values,
          thumbValue: values[index],
          min,
          max: 1,
          step,
          minStepsBetweenValues: steps,
          largeStep: 1,
          shiftKey: false,
          rtl: false,
        }),
      ).toBe(expected)
    },
  )
})

describe('resolveThumbCollision', () => {
  it.each([
    { index: 0, to: 80, gap: 0, expected: [40, 60, 80] },
    { index: 0, to: 80, gap: 5, expected: [35, 55, 80] },
    { index: 2, to: 0, gap: 0, expected: [0, 20, 40] },
    { index: 2, to: 0, gap: 5, expected: [0, 25, 45] },
  ])(
    'swaps past every thumb on a single move to $to with gap $gap',
    ({ index, to, gap, expected }) => {
      const values = [20, 40, 60]
      const direct = resolveThumbCollision(
        'swap',
        values,
        values,
        values,
        index,
        to,
        0,
        100,
        1,
        gap,
      )
      expect(direct).toEqual({ value: expected, thumbIndex: 2 - index, didSwap: true })
    },
  )

  it.each([
    { index: 0, to: 1e-8, expected: [1e-8, 1e-7] },
    { index: 1, to: 9e-8, expected: [0, 9e-8] },
  ])('does not swap before contact at $to', ({ index, to, expected }) => {
    expect(resolveThumbCollision('swap', [0, 1e-7], null, null, index, to, 0, 1, 1e-8, 0)).toEqual({
      value: expected,
      thumbIndex: index,
      didSwap: false,
    })
  })

  it.each(['push', 'none', 'swap'] as const)(
    'preserves tiny steps at the upper bound in %s mode',
    (mode) => {
      const result = resolveThumbCollision(
        mode,
        [0, 2e-13],
        null,
        null,
        0,
        2e-13,
        0,
        2e-13,
        1e-13,
        1,
      )
      expect(result.value).toEqual([1e-13, 2e-13])
    },
  )
})

describe('getSliderRootStyle', () => {
  it.each([
    { name: 'one value', value: 30, min: 0, max: 100, start: '0%', end: '30%' },
    { name: 'an array of one value', value: [30], min: 0, max: 100, start: '0%', end: '30%' },
    { name: 'one value at min', value: 20, min: 20, max: 60, start: '0%', end: '0%' },
    { name: 'two values', value: [80, 260], min: 0, max: 400, start: '20%', end: '65%' },
    { name: 'three values', value: [10, 50, 90], min: 0, max: 100, start: '10%', end: '90%' },
    { name: 'unsorted values', value: [75, 25], min: 0, max: 100, start: '25%', end: '75%' },
    { name: 'values out of bounds', value: [-50, 500], min: 0, max: 100, start: '0%', end: '100%' },
    { name: 'equal values', value: [40, 40], min: 0, max: 100, start: '40%', end: '40%' },
    { name: 'fractional values', value: [0.25, 0.5], min: 0, max: 1, start: '25%', end: '50%' },
    { name: 'a negative min', value: [-50, 50], min: -100, max: 100, start: '25%', end: '75%' },
    { name: 'a range when min is max', value: [5, 5], min: 5, max: 5, start: '0%', end: '0%' },
    { name: 'one value when min is max', value: 5, min: 5, max: 5, start: '0%', end: '0%' },
    { name: 'no value', value: [], min: 0, max: 100, start: '0%', end: '0%' },
  ])('gives $start to $end for $name', ({ value, min, max, start, end }) => {
    const { values } = getSliderValues(value, min, max)
    expect(getSliderRootStyle(values, min, max)).toEqual({
      '--slider-range-start': start,
      '--slider-range-end': end,
    })
  })
})
