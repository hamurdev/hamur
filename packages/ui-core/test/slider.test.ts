import { describe, expect, it } from 'vitest'
import { getSliderKeyDownValue, getSliderRootStyle, getSliderValues } from '../src/slider'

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
