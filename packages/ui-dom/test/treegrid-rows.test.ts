// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TreegridController } from '../src/treegrid'
import type { TreegridRowMeta, TreegridSection } from '../src/treegrid'

afterEach(() => {
  document.body.innerHTML = ''
})

const CHILDREN: Record<string, string[] | undefined> = { src: ['app', 'lib'] }

function setup(items: string[] = ['src', 'docs']) {
  const params: any = {
    items,
    getItemChildren: (item: string) => CHILDREN[item],
    isItemEqualToValue: Object.is,
    selectable: true,
    multiple: true,
    cascade: false,
    disabled: false,
    virtualized: false,
    expanded: [] as string[],
    value: [] as string[],
    getValue: () => params.value,
    getExpanded: () => params.expanded,
  }
  const controller = new TreegridController(() => params)
  const root = document.body.appendChild(document.createElement('table'))
  const parents = {
    header: root.appendChild(document.createElement('thead')),
    body: root.appendChild(document.createElement('tbody')),
    footer: root.appendChild(document.createElement('tfoot')),
  }
  controller.setRootElement(root)
  const count = { meta: 0 }

  function row(name: string, section: TreegridSection = 'body') {
    const element = parents[section].appendChild(document.createElement('tr'))
    element.tabIndex = -1
    const cells = [0, 1].map(() => {
      const cell = element.appendChild(document.createElement('td'))
      cell.tabIndex = -1
      cell.setAttribute('role', 'gridcell')
      return cell
    })
    const meta: TreegridRowMeta = {
      section,
      value: section === 'body' ? name : undefined,
      getRowHeader: () => null,
    }
    element.id = name
    const unregister = controller.registerRow(element, () => {
      count.meta += 1
      return meta
    })
    return { element, cells, meta, unregister }
  }

  /** The grid's rows as `section:element id`, or `section:value` for a row that is not mounted. */
  const rows = (): string[] =>
    (controller as any)
      .getGridRows()
      .map((entry: any) => `${entry.section}:${entry.element?.id ?? `(${entry.tree.value})`}`)

  return { controller, params, parents, row, rows, count }
}

describe('TreegridController rows', () => {
  it('reads each row a bounded number of times while every cell reads its state', () => {
    const items = Array.from({ length: 200 }, (_, index) => `item ${index}`)
    const { controller, row, count } = setup(items)
    row('head', 'header')
    const all = items.map((item) => row(item))
    all[0].cells[1].focus()
    count.meta = 0

    for (const { cells } of all) {
      for (const cell of cells) controller.getCellInfo(cell)
    }

    expect(count.meta).toBeLessThanOrEqual(3 * (items.length + 1))
  })

  it('follows rows that mount, unmount and move', () => {
    const { row, rows, parents } = setup()
    row('h1', 'header')
    row('src')
    row('docs')
    const foot = row('f1', 'footer')
    expect(rows()).toEqual(['header:h1', 'body:src', 'body:docs', 'footer:f1'])

    const second = row('h2', 'header')
    expect(rows()).toEqual(['header:h1', 'header:h2', 'body:src', 'body:docs', 'footer:f1'])

    parents.header.prepend(second.element)
    expect(rows()).toEqual(['header:h2', 'header:h1', 'body:src', 'body:docs', 'footer:f1'])

    foot.element.remove()
    foot.unregister()
    expect(rows()).toEqual(['header:h2', 'header:h1', 'body:src', 'body:docs'])
  })

  it('follows a row that leaves the document and comes back while it stays registered', () => {
    const { row, rows, parents } = setup()
    const head = row('h1', 'header')
    row('src')
    row('docs')
    row('f1', 'footer')
    expect(rows()).toHaveLength(4)

    head.element.remove()
    expect(rows()).toEqual(['body:src', 'body:docs', 'footer:f1'])

    parents.header.append(head.element)
    expect(rows()).toEqual(['header:h1', 'body:src', 'body:docs', 'footer:f1'])
  })

  it('follows the items, the expansion and the children of the items', () => {
    const { params, row, rows } = setup()
    row('src')
    row('docs')
    expect(rows()).toEqual(['body:src', 'body:docs'])

    params.expanded = ['src']
    expect(rows()).toEqual(['body:src', 'body:(app)', 'body:(lib)', 'body:docs'])

    params.getItemChildren = () => undefined
    expect(rows()).toEqual(['body:src', 'body:docs'])

    params.items = ['docs']
    expect(rows()).toEqual(['body:docs'])

    params.items = ['docs', 'src']
    expect(rows()).toEqual(['body:docs', 'body:src'])
  })

  it('follows a row whose value or section changes', () => {
    const { controller, row, rows, parents } = setup()
    const head = row('h1', 'header')
    const first = row('src')
    expect(rows()).toEqual(['header:h1', 'body:src', 'body:(docs)'])

    first.meta.value = 'docs'
    controller.rowChanged()
    expect(rows()).toEqual(['header:h1', 'body:(src)', 'body:src'])

    head.meta.section = 'footer'
    parents.footer.append(head.element)
    controller.rowChanged()
    expect(rows()).toEqual(['body:(src)', 'body:src', 'footer:h1'])
  })

  it.each([
    { target: 'row', reuse: 'other' },
    { target: 'cell', reuse: 'other' },
    { target: 'row', reuse: 'focused' },
    { target: 'cell', reuse: 'focused' },
    { target: 'outside', reuse: 'other' },
  ])('keeps focus on $target after recycling the $reuse row', async ({ target, reuse }) => {
    const { controller, params, row } = setup(['src', 'docs', 'readme'])
    params.virtualized = true
    params.onRowHighlighted = vi.fn()
    const first = row('src')
    const recycled = reuse === 'focused' ? first : row('readme')
    const from = target === 'cell' ? first.cells[1] : first.element
    const to = target === 'cell' ? recycled.cells[1] : recycled.element
    const outside = document.body.appendChild(document.createElement('button'))
    from.addEventListener('keydown', controller.onKeyDown)
    from.focus()
    from.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true }))
    expect(params.onRowHighlighted).toHaveBeenCalledWith(
      'docs',
      expect.objectContaining({ reason: 'keyboard', index: 1 }),
    )
    expect(document.activeElement).toBe(from)
    expect(controller.getTabStopTarget()).toBe(from)

    recycled.meta.value = 'docs'
    recycled.meta.index = 1
    controller.rowChanged()
    if (target === 'outside') outside.focus()
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(document.activeElement).toBe(target === 'outside' ? outside : to)
    expect(controller.getTabStopTarget()).toBe(target === 'outside' ? from : to)
    controller.dispose()
  })

  it('puts the tab stop on the focused cell of a header, body or footer row', async () => {
    const { controller, params, row } = setup()
    const head = [row('h1', 'header'), row('h2', 'header')]
    const body = [row('src'), row('docs')]
    const foot = [row('f1', 'footer'), row('f2', 'footer')]
    const all = [...head, ...body, ...foot]
    const stops = () =>
      all.flatMap(({ element, cells }) =>
        cells.flatMap((cell, column) =>
          controller.getCellInfo(cell).tabStop ? [`${element.id}:${column}`] : [],
        ),
      )

    for (const [index, target] of all.entries()) {
      target.cells[index % 2].focus()
      expect(controller.getTabStopTarget()).toBe(target.cells[index % 2])
      expect(stops()).toEqual([`${target.element.id}:${index % 2}`])
    }

    params.expanded = ['src']
    foot[1].cells[1].focus()
    expect(stops()).toEqual(['f2:1'])

    foot[0].element.remove()
    foot[0].unregister()
    foot[1].cells[1].blur()
    foot[1].cells[1].focus()
    expect(stops()).toEqual(['f2:1'])
    expect(controller.getTabStopTarget()).toBe(foot[1].cells[1])
  })

  it('keeps the rows of a nested treegrid apart from the outer one', () => {
    const outer = setup()
    const inner = setup(['app'])
    const host = outer.row('src')
    outer.row('docs')
    host.cells[1].append(inner.parents.body.parentElement!)
    inner.row('app')

    expect(outer.rows()).toEqual(['body:src', 'body:docs'])
    expect(inner.rows()).toEqual(['body:app'])
  })

  it('answers while the rows are unmounting one by one', () => {
    const { controller, row, rows } = setup()
    const all = [row('h1', 'header'), row('src'), row('docs'), row('f1', 'footer')]
    expect(rows()).toHaveLength(4)

    for (const entry of all) {
      entry.element.remove()
      entry.unregister()
      expect(() => controller.getTabStopTarget()).not.toThrow()
    }
    expect(rows()).toEqual(['body:(src)', 'body:(docs)'])
  })
})
