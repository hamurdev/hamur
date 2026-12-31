// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { loadKernel } from '../../../ui-core/test/primitive/kernel'
import { mount } from './mount'

const PEOPLE = ['ada', 'grace']

describe('dataTablePrimitive in the DOM', () => {
  let k: Awaited<ReturnType<typeof loadKernel>>
  let dt: typeof import('../../src/data-table-primitive')
  const unmounts: (() => void)[] = []
  beforeAll(async () => {
    k = await loadKernel()
    dt = await import('../../src/data-table-primitive')
  })
  afterEach(() => {
    for (const unmount of unmounts.splice(0).toReversed()) unmount()
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  const render = (
    instance: any,
    slot: string,
    tag: string,
    props: Record<string, unknown> = {},
    parent?: Element,
  ) => {
    const part = mount(instance, slot, { tag, props, container: () => parent })
    unmounts.push(part.unmount)
    return part.element
  }

  it.each([
    { label: '  ', reference: '', expected: 'caption' },
    { label: 'People', reference: ' ', expected: null },
    { label: '', reference: 'external', expected: 'external' },
  ])(
    'names a div root with label "$label" and reference "$reference"',
    ({ label, reference, expected }) => {
      const instance = k.kernel.createInstance(dt.dataTablePrimitive, {
        host: k.testHost.host(),
        options: { items: [] },
      })
      const root = render(instance, 'root', 'div', {
        'aria-label': label,
        'aria-labelledby': reference,
      })
      const caption = render(instance, 'caption', 'div', { key: 'caption' }, root)
      caption.textContent = 'People'
      const id = expected === 'caption' ? caption.id : expected
      expect(root.getAttribute('aria-labelledby')).toBe(id)
    },
  )

  /** A Root with a Caption, a Header row of sortable ColumnHeaders and one body Row per value. */
  function dataTable(
    options: Record<string, unknown> = {},
    { checkboxes = false, people = PEOPLE } = {},
  ) {
    const instance = k.kernel.createInstance(dt.dataTablePrimitive, {
      host: k.testHost.host(),
      options,
    })
    const root = render(instance, 'root', 'table')
    render(instance, 'caption', 'caption', { key: 'caption' }, root).textContent = 'People'
    const thead = render(instance, 'header', 'thead', { key: 'head' }, root)
    const headRow = { key: 'head-row', section: 'header', value: undefined } as const
    const tr = render(instance, 'row', 'tr', { ...headRow }, thead)
    const row = { ...headRow, disabled: false, selectable: true }
    const triggers: Record<string, HTMLElement> = {}
    for (const column of ['name', 'role']) {
      const th = render(instance, 'columnHeader', 'th', { key: column, row, column }, tr)
      const header = { key: column, column }
      triggers[column] = render(
        instance,
        'sortTrigger',
        'button',
        { key: `t-${column}`, header },
        th,
      )
      triggers[column].textContent = column
    }
    const tbody = render(instance, 'body', 'tbody', { key: 'body' }, root)
    const rows: Record<string, HTMLElement> = {}
    const checks: Record<string, HTMLElement> = {}
    for (const value of people) {
      const part = {
        key: value,
        section: 'body',
        value,
        disabled: false,
        selectable: true,
      } as const
      rows[value] = render(instance, 'row', 'tr', { key: value, section: 'body', value }, tbody)
      if (checkboxes) {
        const td = render(instance, 'cell', 'td', { key: `c-${value}`, row: part }, rows[value])
        checks[value] = render(
          instance,
          'rowCheckbox',
          'span',
          { key: `x-${value}`, row: part },
          td,
        )
      }
      render(
        instance,
        'rowHeader',
        'th',
        { key: `h-${value}`, row: part },
        rows[value],
      ).textContent = value
      render(instance, 'cell', 'td', { key: `r-${value}`, row: part }, rows[value])
    }
    // A renderer's commit: the parts bound after the first of a task are raised here.
    instance.api.sync()
    return { instance, root, triggers, rows, checks }
  }

  it('renders a native table named by its Caption', () => {
    const { root, rows } = dataTable()
    expect(root.getAttribute('role')).toBe('table')
    expect(root.getAttribute('aria-labelledby')).toBe(
      document.querySelector('caption')!.getAttribute('id'),
    )
    expect(rows.ada.getAttribute('role')).toBe('row')
    expect(rows.ada.querySelector('th')!.getAttribute('role')).toBe('rowheader')
    expect(rows.ada.querySelector('td')!.getAttribute('role')).toBe('cell')
    expect(rows.ada.querySelector('td')!.hasAttribute('tabindex')).toBe(false)
  })

  it('makes the first body cell the one tab stop of a grid', () => {
    const { root, rows } = dataTable({ grid: true })
    expect(root.getAttribute('role')).toBe('grid')
    const stops = [...root.querySelectorAll('th[tabindex="0"], td[tabindex="0"]')]
    expect(stops).toEqual([rows.ada.querySelector('th')])
    expect(rows.grace.querySelector('td')!.getAttribute('role')).toBe('gridcell')
    expect(rows.grace.querySelector('td')!.getAttribute('tabindex')).toBe('-1')
  })

  it('reports the next sort from a SortTrigger and marks its ColumnHeader', () => {
    const onSortChange = vi.fn()
    const { triggers } = dataTable({ onSortChange })
    const header = triggers.name.parentElement!
    expect(header.getAttribute('data-sortable')).toBe('')
    expect(header.hasAttribute('aria-sort')).toBe(false)
    triggers.name.click()
    expect(onSortChange.mock.calls[0][0]).toEqual({ column: 'name', direction: 'ascending' })
    expect(onSortChange.mock.calls[0][1].reason).toBe('trigger-press')
    expect(header.getAttribute('aria-sort')).toBe('ascending')
    expect(triggers.name.getAttribute('data-sort-direction')).toBe('ascending')
    triggers.name.click()
    expect(header.getAttribute('aria-sort')).toBe('descending')
  })

  it('selects a row with its RowCheckbox, which the row header names', () => {
    const onValueChange = vi.fn()
    const { rows, checks } = dataTable(
      { selectable: true, multiple: true, onValueChange },
      { checkboxes: true },
    )
    const header = rows.ada.querySelector('th')!
    expect(checks.ada.getAttribute('aria-labelledby')).toBe(`${checks.ada.id} ${header.id}`)
    expect(checks.ada.getAttribute('aria-checked')).toBe('false')
    checks.ada.click()
    expect(onValueChange.mock.calls[0][0]).toEqual(['ada'])
    expect(checks.ada.getAttribute('aria-checked')).toBe('true')
    expect(rows.ada.getAttribute('data-selected')).toBe('')
    expect(rows.grace.hasAttribute('data-selected')).toBe(false)
  })

  it('shows the Empty row once the mounted body has no rows', () => {
    const instance = k.kernel.createInstance(dt.dataTablePrimitive, {
      host: k.testHost.host(),
      options: {},
    })
    expect(dt.isDataTableEmpty(instance.state as never, instance.options as never)).toBe(false)
    const root = render(instance, 'root', 'table', { 'aria-label': 'People' })
    const tbody = render(instance, 'body', 'tbody', { key: 'body' }, root)
    render(instance, 'empty', 'tr', { key: 'empty' }, tbody)
    expect(root.getAttribute('data-empty')).toBe('')
    expect(tbody.querySelector('tr')!.getAttribute('role')).toBe('row')
  })

  it('holds a disabled table: its SortTriggers ignore presses', () => {
    const onSortChange = vi.fn()
    const { root, triggers } = dataTable({ disabled: true, onSortChange })
    expect(root.getAttribute('data-disabled')).toBe('')
    expect(triggers.name.hasAttribute('disabled')).toBe(true)
    triggers.name.click()
    expect(onSortChange).not.toHaveBeenCalled()
  })

  /** The rows and cells whose info is asked for during `act`, after a table of 20 rows bound. */
  async function evaluated(act: (table: ReturnType<typeof dataTable>) => void) {
    const people = Array.from({ length: 20 }, (_, index) => `p${index}`)
    const table = dataTable(
      { grid: true, selectable: true, multiple: true },
      { checkboxes: true, people },
    )
    const { controller } = table.instance.api
    table.rows.p3.querySelector('th')!.focus()
    await new Promise((resolve) => setTimeout(resolve, 0))
    const rows = vi.spyOn(controller, 'getRowInfo')
    const cells = vi.spyOn(controller, 'getCellInfo')
    act(table)
    await new Promise((resolve) => setTimeout(resolve, 0))
    const names = (calls: unknown[][]) =>
      new Set(
        calls.map(
          ([element]) => (element as HTMLElement).closest('tr')!.querySelector('th')!.textContent!,
        ),
      )
    return { rows: names(rows.mock.calls), cells: names(cells.mock.calls) }
  }

  it('evaluates only the rows a key moves between', async () => {
    const work = await evaluated(({ rows }) => {
      rows.p3
        .querySelector('th')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    })
    expect(document.activeElement!.textContent).toBe('p4')
    expect([...work.rows].toSorted()).toEqual(['p3', 'p4'])
    expect([...work.cells].toSorted()).toEqual(['p3', 'p4'])
  })

  it('evaluates nothing again for a notification after a key, with nothing else changed', async () => {
    const work = await evaluated(({ instance, rows }) => {
      rows.p3
        .querySelector('th')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
      const controller = (instance.api as { controller: { notify(): void } }).controller
      vi.mocked(controller as any).getRowInfo.mockClear()
      controller.notify()
    })
    expect([...work.rows]).toEqual([])
  })

  it('evaluates only the row that is checked', async () => {
    const work = await evaluated(({ checks }) => checks.p7.click())
    // The tab stop stays on p3, which is evaluated with it.
    expect([...work.rows].toSorted()).toEqual(['p3', 'p7'])
  })
})
