import { afterEach, expect, it } from 'vitest'
import { calendarCellClassName, calendarPeriodCellClassName } from '../../styles/calendar.ts'
import { contextMenuItemIndicatorClassName } from '../../styles/context-menu.ts'
import { dataTablePaginationButtonsClassName } from '../../styles/data-table.ts'
import { dropdownMenuItemIndicatorClassName } from '../../styles/dropdown-menu.ts'
import { menubarItemIndicatorClassName } from '../../styles/menubar.ts'
import { meterValueClassName } from '../../styles/meter.ts'
import { meterGroupValueClassName } from '../../styles/meter-group.ts'
import { monthCalendarCellClassName } from '../../styles/month-calendar.ts'
import { progressValueClassName } from '../../styles/progress.ts'
import { progressGroupValueClassName } from '../../styles/progress-group.ts'
import { selectItemIndicatorClassName } from '../../styles/select.ts'
import { treeItemContentClassName } from '../../styles/tree.ts'
import { treeSelectItemContentClassName } from '../../styles/tree-select.ts'
import { yearCalendarCellClassName } from '../../styles/year-calendar.ts'

function row(className: string) {
  const parent = document.body.appendChild(document.createElement('div'))
  parent.dir = 'rtl'
  parent.style.cssText = 'position:relative;display:flex;width:400px;--cell-radius:8px'
  parent.append('Übertragungsgeschwindigkeit')
  const part = parent.appendChild(document.createElement('span'))
  part.className = className
  part.textContent = '45%'
  return part
}

afterEach(() => document.body.replaceChildren())

for (const [name, classes] of Object.entries({
  meter: meterValueClassName,
  meterGroup: meterGroupValueClassName,
  progress: progressValueClassName,
  progressGroup: progressGroupValueClassName,
})) {
  it(`places the ${name} value at the inline end after direction changes`, () => {
    const value = row(classes)
    const parent = value.parentElement!
    expect(value.getBoundingClientRect().left).toBe(parent.getBoundingClientRect().left)
    parent.dir = 'ltr'
    expect(value.getBoundingClientRect().right).toBe(parent.getBoundingClientRect().right)
  })
}

for (const [name, classes] of Object.entries({
  tree: treeItemContentClassName,
  treeSelect: treeSelectItemContentClassName,
})) {
  it(`indents ${name} from the start of the row`, () => {
    const item = row(classes)
    item.style.setProperty('--tree-item-level', '3')
    const style = getComputedStyle(item)
    expect(parseFloat(style.paddingInlineStart)).toBeGreaterThan(parseFloat(style.paddingInlineEnd))
  })
}

for (const [name, classes] of Object.entries({
  select: selectItemIndicatorClassName,
  contextMenu: contextMenuItemIndicatorClassName,
  dropdownMenu: dropdownMenuItemIndicatorClassName,
  menubar: menubarItemIndicatorClassName,
})) {
  it(`mirrors the ${name} indicator with the row`, () => {
    const indicator = row(classes)
    const parent = indicator.parentElement!
    const offset = () => indicator.getBoundingClientRect().left - parent.getBoundingClientRect().left
    const rtl = offset()
    parent.dir = 'ltr'
    const ltr = offset()
    expect(rtl).not.toBe(ltr)
    expect(rtl + ltr + indicator.getBoundingClientRect().width).toBeCloseTo(400)
  })
}

for (const [name, classes] of Object.entries({
  day: calendarCellClassName,
  period: calendarPeriodCellClassName,
  month: monthCalendarCellClassName,
  year: yearCalendarCellClassName,
})) {
  it(`rounds the leading edge of the first ${name} in a range`, () => {
    const cell = row(classes)
    cell.setAttribute('data-range-start', '')
    const style = getComputedStyle(cell)
    expect(parseFloat(style.borderStartStartRadius)).toBeGreaterThan(0)
    expect(parseFloat(style.borderStartEndRadius)).toBe(0)
  })
}

it('mirrors pagination chevrons in RTL and restores them in an LTR island', () => {
  const buttons = row(dataTablePaginationButtonsClassName)
  const button = buttons.appendChild(document.createElement('button'))
  const icon = button.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'svg'))
  expect(getComputedStyle(icon).scale.split(' ')[0]).toBe('-1')
  buttons.dir = 'ltr'
  expect(getComputedStyle(icon).scale).toBe('none')
})
