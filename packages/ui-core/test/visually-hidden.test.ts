import { describe, expect, it } from 'vitest'
import {
  getVisuallyHiddenProps,
  visuallyHiddenCssText,
  visuallyHiddenPrimitive,
  visuallyHiddenStyle,
} from '../src/index'
import type { OptionDescriptor } from '../src/primitive/options'
import {
  getHiddenInputStyle,
  visuallyHiddenInput,
  visuallyHiddenInputPinned,
} from '../src/checked-control'
import { styleToString } from '../src/props'

const ROW_5 = {
  clipPath: 'inset(50%)',
  overflow: 'hidden',
  whiteSpace: 'nowrap',
  border: 0,
  padding: 0,
  width: '1px',
  height: '1px',
  margin: '-1px',
  position: 'absolute',
}

describe('visuallyHiddenStyle', () => {
  it('has the keys and values of row 5, in order', () => {
    expect(visuallyHiddenStyle).toEqual(ROW_5)
    expect(Object.keys(visuallyHiddenStyle)).toEqual(Object.keys(ROW_5))
  })

  it('is frozen', () => {
    expect(Object.isFrozen(visuallyHiddenStyle)).toBe(true)
  })

  it('is the style the hidden input uses', () => {
    expect(visuallyHiddenInput).toBe(visuallyHiddenStyle)
  })

  it('is what getVisuallyHiddenProps returns as its style', () => {
    expect(getVisuallyHiddenProps().style).toBe(visuallyHiddenStyle)
  })

  it('has the declarations of visuallyHiddenCssText', () => {
    expect(visuallyHiddenCssText).toBe(styleToString(visuallyHiddenStyle))
    expect(visuallyHiddenCssText).toContain('clip-path: inset(50%)')
    expect(visuallyHiddenCssText).toContain('position: absolute')
  })

  it('has no option with a default', () => {
    const options = Object.values<OptionDescriptor<unknown>>(visuallyHiddenPrimitive.options)
    expect(options.filter((descriptor) => descriptor.default !== undefined)).toEqual([])
  })
})

describe('the hidden input style', () => {
  it('keeps the declarations of the named input', () => {
    expect({ ...visuallyHiddenInput }).toEqual(ROW_5)
    expect(getHiddenInputStyle('field')).toBe(visuallyHiddenInput)
  })

  it('keeps the pinned values of the unnamed input', () => {
    expect({ ...visuallyHiddenInputPinned }).toEqual({
      clipPath: 'inset(50%)',
      overflow: 'hidden',
      whiteSpace: 'nowrap',
      border: 0,
      padding: 0,
      width: 0,
      height: 0,
      margin: 0,
      position: 'fixed',
      top: 0,
      left: 0,
    })
    expect(getHiddenInputStyle(undefined)).toBe(visuallyHiddenInputPinned)
  })
})
