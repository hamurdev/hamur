// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reset } from '@hamur/ui-utils/warn'
import { CascaderNameCheck } from '../src/cascader'
import { DataTableNameCheck } from '../src/data-table'
import { DateFieldNameCheck } from '../src/dateField'
import { GridListNameCheck } from '../src/grid-list'
import { ListboxNameCheck } from '../src/listbox'
import { StepperNameCheck } from '../src/stepper'
import { TagListNameCheck } from '../src/tag-list'
import { WeekPickerTriggerNameCheck } from '../src/weekPicker'
import { TreeNameCheck } from '../src/tree'
import { TreegridNameCheck } from '../src/treegrid'

beforeEach(() => {
  reset()
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  reset()
})

describe.each([
  { name: 'CascaderNameCheck', Check: CascaderNameCheck },
  { name: 'DataTableNameCheck', Check: DataTableNameCheck },
  { name: 'DateFieldNameCheck', Check: DateFieldNameCheck },
  { name: 'GridListNameCheck', Check: GridListNameCheck },
  { name: 'ListboxNameCheck', Check: ListboxNameCheck },
  { name: 'StepperNameCheck', Check: StepperNameCheck },
  { name: 'TreeNameCheck', Check: TreeNameCheck },
  { name: 'TreegridNameCheck', Check: TreegridNameCheck },
])('$name', ({ Check }) => {
  it('warns once after commit for whitespace-only names', () => {
    const check = new Check()
    check.check('  ')
    check.check(' \t ')
    expect(console.warn).not.toHaveBeenCalled()
    vi.runAllTimers()
    expect(console.warn).toHaveBeenCalledOnce()
    check.dispose()
  })

  it('cancels the warning when a label arrives or the part unmounts', () => {
    const check = new Check()
    check.check(undefined)
    expect(vi.getTimerCount()).toBe(1)
    check.check(' Options ')
    vi.runAllTimers()
    expect(console.warn).not.toHaveBeenCalled()
    check.check(null)
    expect(vi.getTimerCount()).toBe(1)
    check.dispose()
    vi.runAllTimers()
    expect(console.warn).not.toHaveBeenCalled()
  })
})

it('warns for a blank tag list label and identifies the part', () => {
  const check = new TagListNameCheck()
  check.check('  ', 'TagsInput.List')
  vi.runAllTimers()
  expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('<TagsInput.List>'))
  check.dispose()
})

it('rechecks a week trigger after its content mounts and ignores blank attributes', () => {
  const trigger = document.createElement('button')
  trigger.setAttribute('aria-label', '  ')
  trigger.setAttribute('aria-labelledby', '')
  const check = new WeekPickerTriggerNameCheck()
  check.check(trigger)
  trigger.textContent = 'Pick a week'
  vi.runAllTimers()
  expect(console.warn).not.toHaveBeenCalled()
  trigger.textContent = ''
  check.check(trigger)
  vi.runAllTimers()
  expect(console.warn).toHaveBeenCalledOnce()
  check.dispose()
})
