import { describe, expect, it, vi } from 'vitest'
import { createChangeEventDetails, REASONS } from '../src/events'
import {
  accordionStateAttributesMapping,
  commitAccordionValue,
  getAccordionItemState,
  getAccordionPanelProps,
  getAccordionPanelSizeStyle,
  getAccordionTriggerProps,
  getNextAccordionValue,
  handleAccordionItemOpenChange,
  isKeepMountedIgnored,
  resolveAccordionItemDisabled,
} from '../src/accordion'

describe('getNextAccordionValue', () => {
  it.each([
    {
      name: 'opens an item of a single accordion',
      multiple: false,
      value: [],
      item: 'a',
      open: true,
      expected: ['a'],
    },
    {
      name: 'replaces the open item of a single accordion',
      multiple: false,
      value: ['a'],
      item: 'b',
      open: true,
      expected: ['b'],
    },
    {
      name: 'closes the pressed item of a single accordion',
      multiple: false,
      value: ['a'],
      item: 'a',
      open: false,
      expected: [],
    },
    {
      name: 'keeps an already open item open in a single accordion',
      multiple: false,
      value: ['a'],
      item: 'a',
      open: true,
      expected: ['a'],
    },
    {
      name: 'preserves the open item when closing a different item in a single accordion',
      multiple: false,
      value: ['a'],
      item: 'b',
      open: false,
      expected: ['a'],
    },
    {
      name: 'does not duplicate an already open item in a multiple accordion',
      multiple: true,
      value: ['a'],
      item: 'a',
      open: true,
      expected: ['a'],
    },
    {
      name: 'adds an item to a multiple accordion',
      multiple: true,
      value: ['a'],
      item: 'b',
      open: true,
      expected: ['a', 'b'],
    },
    {
      name: 'removes an item from a multiple accordion',
      multiple: true,
      value: ['a', 'b'],
      item: 'a',
      open: false,
      expected: ['b'],
    },
  ])('$name', ({ multiple, value, item, open, expected }) => {
    expect(getNextAccordionValue({ multiple, value, itemValue: item, nextOpen: open })).toEqual(
      expected,
    )
  })

  describe.each([
    { name: 'single', multiple: false },
    { name: 'multiple', multiple: true },
  ])('$name accordion', ({ multiple }) => {
    it('preserves the value reference for redundant requests', () => {
      const value = ['a']
      expect(getNextAccordionValue({ multiple, value, itemValue: 'a', nextOpen: true })).toBe(value)
      expect(getNextAccordionValue({ multiple, value, itemValue: 'b', nextOpen: false })).toBe(
        value,
      )
    })

    it('opens and closes a NaN item', () => {
      const value = multiple ? [1] : []
      const opened = getNextAccordionValue({ multiple, value, itemValue: NaN, nextOpen: true })
      expect(opened).toEqual([...value, NaN])
      expect(
        getNextAccordionValue({ multiple, value: opened, itemValue: NaN, nextOpen: false }),
      ).toEqual(value)
    })
  })

  it('treats additional values as closed in single mode', () => {
    const value = ['a', 'b']
    const options = { value, itemValue: 'b', multiple: false }
    expect(getNextAccordionValue({ ...options, nextOpen: false })).toBe(value)
    expect(getNextAccordionValue({ ...options, nextOpen: true })).toEqual(['b'])
  })

  it('treats positive and negative zero as the same item when closing', () => {
    expect(
      getNextAccordionValue({ multiple: true, value: [0, 1], itemValue: -0, nextOpen: false }),
    ).toEqual([1])
  })

  it('keeps an array item value whole', () => {
    expect(
      getNextAccordionValue({
        multiple: true,
        value: [['a']],
        itemValue: ['b'],
        nextOpen: true,
      }),
    ).toEqual([['a'], ['b']])
  })
})

describe('commitAccordionValue', () => {
  it.each([{ multiple: false }, { multiple: true }])(
    'skips callbacks for unchanged open and closed items (multiple=$multiple)',
    ({ multiple }) => {
      const onValueChange = vi.fn()
      const setValue = vi.fn()
      const request = (itemValue: string, nextOpen: boolean) =>
        commitAccordionValue({
          multiple,
          value: ['a'],
          itemValue,
          nextOpen,
          details: createChangeEventDetails(REASONS.triggerPress),
          onValueChange,
          setValue,
        })
      request('a', true)
      request('b', false)
      expect(onValueChange).not.toHaveBeenCalled()
      expect(setValue).not.toHaveBeenCalled()
      request('a', false)
      expect(onValueChange).toHaveBeenCalledOnce()
      expect(setValue).toHaveBeenCalledWith([])
    },
  )

  function run(cancel: boolean) {
    const details = createChangeEventDetails(REASONS.triggerPress)
    const onValueChange = vi.fn((_value: string[], d: typeof details) => {
      if (cancel) {
        d.cancel()
      }
    })
    const setValue = vi.fn()
    commitAccordionValue({
      multiple: true,
      value: ['a'],
      itemValue: 'b',
      nextOpen: true,
      details,
      onValueChange,
      setValue,
    })
    return { onValueChange, setValue, details }
  }

  it('reports the next value, then commits it', () => {
    const { onValueChange, setValue, details } = run(false)
    expect(onValueChange).toHaveBeenCalledWith(['a', 'b'], details)
    expect(setValue).toHaveBeenCalledWith(['a', 'b'])
  })

  it('does not commit a canceled change', () => {
    const { onValueChange, setValue } = run(true)
    expect(onValueChange).toHaveBeenCalledTimes(1)
    expect(setValue).not.toHaveBeenCalled()
  })
})

describe('handleAccordionItemOpenChange', () => {
  it('passes the change on to the root after the item handler', () => {
    const calls: string[] = []
    const details = createChangeEventDetails(REASONS.triggerPress)
    handleAccordionItemOpenChange({
      nextOpen: true,
      details,
      onOpenChange: () => calls.push('item'),
      handleValueChange: () => calls.push('root'),
    })
    expect(calls).toEqual(['item', 'root'])
  })

  it('stops when the item handler cancels', () => {
    const details = createChangeEventDetails(REASONS.triggerPress)
    const handleValueChange = vi.fn()
    handleAccordionItemOpenChange({
      nextOpen: true,
      details,
      onOpenChange: (_open, d) => d.cancel(),
      handleValueChange,
    })
    expect(handleValueChange).not.toHaveBeenCalled()
  })
})

describe('accordion state and props', () => {
  it('derives the item state from the root state', () => {
    const rootState = { value: ['a'], disabled: false, orientation: 'vertical' } as const
    expect(
      getAccordionItemState({ rootState, open: false, mounted: true, index: 2, disabled: true }),
    ).toEqual({ ...rootState, hidden: false, index: 2, disabled: true, open: false })
    expect(
      getAccordionItemState({ rootState, open: false, mounted: false, index: 0, disabled: false })
        .hidden,
    ).toBe(true)
  })

  it.each([
    { rootDisabled: false, itemDisabled: false, expected: false },
    { rootDisabled: false, itemDisabled: true, expected: true },
    { rootDisabled: true, itemDisabled: false, expected: true },
    { rootDisabled: true, itemDisabled: true, expected: true },
  ])(
    'derives disabled state for rootDisabled=$rootDisabled and itemDisabled=$itemDisabled',
    ({ rootDisabled, itemDisabled, expected }) => {
      const state = getAccordionItemState({
        rootState: { value: ['a'], disabled: rootDisabled, orientation: 'vertical' },
        open: true,
        mounted: true,
        index: 0,
        disabled: itemDisabled,
      })
      expect(state.disabled).toBe(expected)
    },
  )

  it('disables an item by the root or by its own prop', () => {
    expect(resolveAccordionItemDisabled(false, true)).toBe(true)
    expect(resolveAccordionItemDisabled(true, false)).toBe(true)
    expect(resolveAccordionItemDisabled(false, false)).toBe(false)
  })

  it('points the trigger at the panel only while open', () => {
    const onClick = vi.fn()
    expect(getAccordionTriggerProps({ open: true, panelId: 'p', id: 't', onClick })).toEqual({
      'aria-controls': 'p',
      'aria-expanded': true,
      id: 't',
      onClick,
    })
    expect(
      getAccordionTriggerProps({ open: false, panelId: 'p', id: 't', onClick })['aria-controls'],
    ).toBe(undefined)
  })

  it('labels the panel by its trigger', () => {
    expect(getAccordionPanelProps('t')).toEqual({ 'aria-labelledby': 't', role: 'region' })
  })

  it('sizes the panel with auto until measured', () => {
    expect(getAccordionPanelSizeStyle(undefined, 20)).toEqual({
      '--accordion-panel-height': 'auto',
      '--accordion-panel-width': '20px',
    })
  })

  it('ignores keepMounted=false only with hiddenUntilFound', () => {
    expect(isKeepMountedIgnored(true, false)).toBe(true)
    expect(isKeepMountedIgnored(true, undefined)).toBe(false)
    expect(isKeepMountedIgnored(false, false)).toBe(false)
    expect(isKeepMountedIgnored(undefined, false)).toBe(false)
  })

  it('maps the open, index and transition state to data attributes', () => {
    const mapping = accordionStateAttributesMapping
    expect(mapping.open?.(true)).toEqual({ 'data-open': '' })
    expect(mapping.open?.(false)).toEqual({ 'data-closed': '' })
    expect(mapping.index?.(3)).toEqual({ 'data-index': '3' })
    expect(mapping.transitionStatus?.('starting')).toEqual({ 'data-starting-style': '' })
    expect(mapping.transitionStatus?.('ending')).toEqual({ 'data-ending-style': '' })
    expect(mapping.transitionStatus?.('idle')).toBe(null)
    expect(mapping.value?.(['a'])).toBe(null)
  })
})
