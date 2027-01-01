// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_TREEGRID_LABELS } from '@hamur/ui-core/treegrid'
import { TreegridController } from '../src/treegrid'
import type { TreegridRowMeta, TreegridSection } from '../src/treegrid'

afterEach(() => {
  document.body.innerHTML = ''
})

const CHILDREN: Record<string, string[] | undefined> = { src: ['app', 'lib'] }

function setup(items: string[] = ['src', 'docs']) {
  const params: any = {
    items,
    labels: DEFAULT_TREEGRID_LABELS,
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
  it.each([
    { name: 'canceled', cancel: true, concurrent: false, disabled: false, count: 0 },
    { name: 'already opened', cancel: false, concurrent: true, disabled: false, count: 1 },
    { name: 'disabled', cancel: false, concurrent: false, disabled: true, count: 0 },
  ])('counts only newly accepted lazy siblings when $name', async (test) => {
    const { controller, params, row } = setup()
    params.getItemChildren = () => null
    params.isItemEqualToValue = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
    const first = row('src')
    row('docs')
    const pending = Promise.withResolvers<string[]>()
    params.loadChildren = vi.fn(() => pending.promise)
    params.commitExpanded = vi.fn(() => !test.cancel)
    const announce = vi.spyOn(controller as any, 'announce')
    first.element.addEventListener('keydown', controller.onKeyDown)
    first.element.focus()
    first.element.dispatchEvent(new KeyboardEvent('keydown', { key: '*', cancelable: true }))
    expect(params.loadChildren).toHaveBeenCalledTimes(2)
    if (test.concurrent) params.expanded = ['SRC']
    params.disabled = test.disabled
    pending.resolve(['child'])
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(params.commitExpanded).toHaveBeenCalledTimes(test.disabled ? 0 : 1)
    if (!test.disabled) {
      expect(params.commitExpanded.mock.calls[0][0]).toEqual(
        test.concurrent ? ['SRC', 'docs'] : ['src', 'docs'],
      )
    }
    const expanded = announce.mock.calls.filter(([event]) => event.type === 'expandedSiblings')
    expect(expanded).toEqual(test.count ? [[{ type: 'expandedSiblings', count: test.count }]] : [])
    controller.dispose()
  })

  it('counts only selectable leaves for cascade select-all', () => {
    const { controller, params } = setup(['src', 'docs', 'readme'])
    params.cascade = true
    params.isItemDisabled = (item: string) => item === 'app' || item === 'lib'
    params.isItemSelectable = (item: string) => item !== 'readme'
    params.value = ['docs']
    expect(controller.getSelectAllInfo(false)).toMatchObject({
      checked: true,
      indeterminate: false,
      disabled: false,
    })
    params.items = ['src', 'readme']
    expect(controller.getSelectAllInfo(false).disabled).toBe(true)
    controller.dispose()
  })

  it.each([false, true])(
    'keeps cascade select-all scoped to selectable leaves after loading (already selected = %s)',
    async (alreadySelected) => {
      const { controller, params } = setup()
      params.cascade = true
      params.cascadeValue = 'leaves'
      params.getItemChildren = (item: string) => (item === 'src' ? null : undefined)
      params.isItemSelectable = (item: string) => item !== 'docs' && item !== 'lib'
      const pending = Promise.withResolvers<string[]>()
      params.loadChildren = vi.fn(() => pending.promise)
      params.commit = vi.fn((next: string[]) => {
        params.value = next
        return true
      })

      controller.onSelectAllPress(new Event('click'), 'keyboard')
      expect(params.loadChildren).toHaveBeenCalledTimes(1)
      expect(params.commit).not.toHaveBeenCalled()
      params.getItemChildren = (item: string) => CHILDREN[item]
      if (alreadySelected) params.value = ['app']
      pending.resolve(['app', 'lib'])
      await vi.waitFor(() => expect(params.commit).toHaveBeenCalledTimes(1))
      expect(params.value).toEqual(['app'])

      controller.onSelectAllPress(new Event('click'), 'keyboard')
      expect(params.value).toEqual([])
      controller.dispose()
    },
  )

  it('disables cascade select-all when no row accepts selection', () => {
    const { controller, params } = setup(['a', 'b'])
    params.cascade = true
    params.isItemSelectable = () => false
    params.commit = vi.fn()
    expect(controller.getSelectAllInfo(false).disabled).toBe(true)
    controller.onSelectAllPress(new Event('click'), 'keyboard')
    expect(params.commit).not.toHaveBeenCalled()
    controller.dispose()
  })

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

  it('keeps one mounted tab stop as a virtual window moves and restores the preferred cell', () => {
    const { controller, params, row } = setup(['src', 'docs', 'readme'])
    params.virtualized = true
    const docs = row('docs')
    const readme = row('readme')
    const stops = () =>
      [docs, readme].filter(({ element, meta }) => controller.getRowInfo(element, meta).tabStop)
    expect(controller.getTabStopTarget()).toBe(docs.element)
    expect(stops()).toEqual([docs])

    const first = row('src')
    first.cells[1].focus()
    document.body.appendChild(document.createElement('button')).focus()
    expect(controller.getTabStopTarget()).toBe(first.cells[1])
    first.unregister()
    first.element.remove()
    expect(controller.getTabStopTarget()).toBe(docs.element)
    expect(stops()).toEqual([docs])

    const restored = row('src')
    expect(controller.getTabStopTarget()).toBe(restored.cells[1])
    expect(stops()).toEqual([])
    controller.dispose()
  })

  it.each(['header', 'footer'] as const)(
    'remembers a %s cell after an earlier row is removed',
    (section) => {
      const { controller, row } = setup()
      row('src')
      const first = row('first', section)
      const second = row('second', section)
      second.cells[1].focus()
      expect(controller.getTabStopTarget()).toBe(second.cells[1])
      document.body.appendChild(document.createElement('button')).focus()
      first.element.remove()
      first.unregister()
      expect(controller.getTabStopTarget()).toBe(second.cells[1])
      controller.dispose()
    },
  )

  it.each([
    { target: 'row', reuse: 'other' },
    { target: 'cell', reuse: 'other' },
    { target: 'row', reuse: 'focused' },
    { target: 'cell', reuse: 'focused' },
    { target: 'outside', reuse: 'other' },
    { target: 'blurred', reuse: 'other' },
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
    const left = target === 'outside' || target === 'blurred'
    if (left) outside.focus()
    if (target === 'blurred') outside.blur()
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(document.activeElement).toBe(target === 'blurred' ? document.body : left ? outside : to)
    expect(controller.getTabStopTarget()).toBe(left ? from : to)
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
    expect(stops()).toEqual(['f2:1'])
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
