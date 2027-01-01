// @vitest-environment jsdom
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { DEFAULT_TREE_LABELS } from '@hamur/ui-core'
import { defaultItemEquality } from '@hamur/ui-core/item-equality'
import {
  TreeController,
  createTreeChangeDetails,
  getTreeHiddenInputs,
  getTreeItemProps,
  getTreeRootProps,
} from '../src/tree'
import type { TreeControllerParams, TreeItemMeta, TreeKeyboardEvent } from '../src/tree'

/**
 * The DOM glue of Tree without a framework: a small adapter holds the value and the expansion,
 * registers one element per item of the data, and sends key and click events to the controller.
 * The behavior tests cover the same paths through every adapter.
 */

const CHILDREN: Record<string, readonly string[]> = {
  docs: ['intro', 'api'],
  api: ['tree', 'select'],
  reports: ['q3', 'q4'],
}
const ROOTS = ['docs', 'reports', 'readme']
const NAMES: Record<string, string> = {
  docs: 'Docs',
  intro: 'Intro',
  api: 'API',
  tree: 'Tree',
  select: 'Select',
  reports: 'Reports',
  q3: 'Q3',
  q4: 'Q4',
  readme: 'Readme',
}

const controllers: TreeController[] = []

afterEach(() => {
  controllers.splice(0).forEach((controller) => controller.dispose())
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

function setup(
  options: {
    params?: Partial<TreeControllerParams>
    value?: unknown
    expanded?: string[]
    disabled?: string[]
  } = {},
) {
  let value: unknown = options.value ?? (options.params?.multiple ? [] : null)
  let expanded: unknown[] = options.expanded ?? []
  const commits: { value: unknown; reason: string; item: unknown }[] = []
  const expandedCommits: { value: unknown[]; reason: string }[] = []
  const root = document.createElement('div')
  root.setAttribute('role', 'tree')
  const status = document.createElement('div')
  document.body.append(root, status)

  const params: TreeControllerParams = {
    multiple: false,
    cascade: false,
    cascadeValue: 'all',
    selectable: true,
    disallowEmptySelection: false,
    expandOnPress: true,
    readOnly: false,
    disabled: false,
    orientation: 'vertical',
    loopFocus: false,
    direction: 'ltr',
    allowMove: false,
    isItemEqualToValue: Object.is,
    items: ROOTS,
    getItemChildren: (item: string) => CHILDREN[item],
    itemToStringLabel: (item: string) => NAMES[item],
    labels: DEFAULT_TREE_LABELS,
    getValue: () => value,
    getExpanded: () => expanded,
    commit(next, reason, _event, extra) {
      commits.push({ value: next, reason, item: extra.item })
      value = next
    },
    commitExpanded(next, reason) {
      expandedCommits.push({ value: next, reason })
      expanded = next
      return true
    },
    onStateChange() {},
    ...options.params,
  }
  const controller = new TreeController(() => params)
  controllers.push(controller)
  controller.setRootElement(root)
  controller.setStatusElement(status)
  Object.assign(status, controller.getStatusProps())

  const elements: Record<string, HTMLElement> = {}
  for (const name of Object.keys(NAMES)) {
    const element = document.createElement('div')
    element.textContent = NAMES[name]
    element.tabIndex = -1
    root.append(element)
    elements[name] = element
    const meta: TreeItemMeta = {
      value: name,
      parent: null,
      disabled: options.disabled?.includes(name) ?? false,
      selectable: undefined,
      expandable: false,
      hasGroup: false,
      active: false,
      getText: () => NAMES[name],
    }
    controller.registerItem(element, () => meta)
  }

  const key = (target: string, pressed: string, modifiers: Partial<TreeKeyboardEvent> = {}) => {
    const event: TreeKeyboardEvent = {
      key: pressed,
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      target: elements[target],
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
      ...modifiers,
    }
    controller.onKeyDown(event)
    return event
  }

  const rows = () => controller.getRows().map((row) => row.value)

  return {
    controller,
    elements,
    status,
    commits,
    expandedCommits,
    key,
    rows,
    params,
    getValue: () => value,
    getExpanded: () => expanded,
  }
}

describe('TreeController', () => {
  it('lists the visible rows from the data and the expansion', () => {
    const { rows } = setup({ expanded: ['docs'] })
    expect(rows()).toEqual(['docs', 'intro', 'api', 'reports', 'readme'])
  })

  it('reports level, position, size and the tab stop of an item', () => {
    const { controller } = setup({ expanded: ['docs'] })
    const info = controller.getItemInfo('api', 1)
    expect(info).toMatchObject({ level: 2, posinset: 2, setsize: 2, branch: true, expanded: false })
    expect(controller.getItemInfo('docs', 1).tabStop).toBe(true)
    expect(controller.getItemInfo('readme', 1).branch).toBe(false)
  })

  it('puts the tab stop on the nearest visible ancestor of the selection', () => {
    const { controller } = setup({ value: 'q3' })
    expect(controller.getTabStopElement()?.textContent).toBe('Reports')
  })

  it('Down and Up move focus over the visible rows', () => {
    const { elements, key } = setup({ expanded: ['docs'] })
    elements.docs.focus()
    key('docs', 'ArrowDown')
    expect(document.activeElement).toBe(elements.intro)
    key('intro', 'ArrowUp')
    expect(document.activeElement).toBe(elements.docs)
  })

  it('Right expands a closed parent and then enters it; Left goes back and collapses', () => {
    const { elements, key, expandedCommits, getExpanded } = setup()
    elements.docs.focus()
    key('docs', 'ArrowRight')
    expect(getExpanded()).toEqual(['docs'])
    expect(expandedCommits[0].reason).toBe('keyboard')
    key('docs', 'ArrowRight')
    expect(document.activeElement).toBe(elements.intro)
    key('intro', 'ArrowLeft')
    expect(document.activeElement).toBe(elements.docs)
    key('docs', 'ArrowLeft')
    expect(getExpanded()).toEqual([])
  })

  it('* expands the closed siblings of the focused item in one change', () => {
    const { elements, key, expandedCommits, getExpanded } = setup()
    elements.docs.focus()
    key('docs', '*')
    expect(expandedCommits).toHaveLength(1)
    expect(getExpanded().toSorted()).toEqual(['docs', 'reports'])
  })

  it('Enter selects in single mode with reason keyboard, and the click selects with pointer', () => {
    const { controller, elements, key, commits } = setup()
    elements.readme.focus()
    key('readme', 'Enter')
    expect(commits.at(-1)).toMatchObject({ value: 'readme', reason: 'keyboard', item: 'readme' })
    const click = new MouseEvent('click', { detail: 1 })
    Object.defineProperty(click, 'target', { value: elements.docs })
    controller.onItemClick(elements.docs, click)
    expect(commits.at(-1)).toMatchObject({ value: 'docs', reason: 'pointer' })
  })

  it('a disabled item takes focus but is neither selected nor expanded', () => {
    const { elements, key, commits, expandedCommits } = setup({ disabled: ['docs'] })
    elements.docs.focus()
    key('docs', 'Enter')
    key('docs', 'ArrowRight')
    expect(commits).toHaveLength(0)
    expect(expandedCommits).toHaveLength(0)
  })

  it.each(['roving', 'virtual'] as const)(
    'Shift-click selects across %s focus changes',
    (focusMode) => {
      const { controller, elements, getValue } = setup({ params: { multiple: true, focusMode } })
      function click(element: HTMLElement, shiftKey: boolean) {
        element.addEventListener('focus', () => controller.onItemFocus(element))
        element.addEventListener('click', (event) => controller.onItemClick(element, event))
        element.dispatchEvent(new MouseEvent('click', { detail: 1, shiftKey }))
      }
      click(elements.readme, false)
      expect(getValue()).toEqual(['readme'])
      click(elements.docs, true)
      expect((getValue() as string[]).toSorted()).toEqual(['docs', 'readme', 'reports'])
    },
  )

  it('applies a replacement disabled predicate to the current rows', () => {
    const { controller, params } = setup({ params: { isItemDisabled: () => false } })
    expect(controller.getItemInfo('docs', 1).disabled).toBe(false)
    params.isItemDisabled = (item) => item === 'docs'
    expect(controller.getItemInfo('docs', 1).disabled).toBe(true)
  })

  it('refreshes labels of unmounted rows when the formatter changes', () => {
    const { controller, params } = setup({
      params: { items: ['offscreen'], itemToStringLabel: () => 'Previous' },
    })
    expect(controller.getItemText('offscreen')).toBe('Previous')
    params.itemToStringLabel = () => 'Updated'
    expect(controller.getItemText('offscreen')).toBe('Updated')
  })

  it.each([true, false])('handles indicator focus with disabled=%s', (disabled) => {
    const { controller, elements, getValue } = setup({
      params: { multiple: true, disabled },
      value: ['readme'],
    })
    expect(document.activeElement).not.toBe(elements.readme)
    controller.onIndicatorPress(elements.readme, new MouseEvent('click', { detail: 1 }))
    expect(document.activeElement === elements.readme).toBe(!disabled)
    expect(getValue()).toEqual(disabled ? ['readme'] : [])
  })

  it('Shift+Down extends the range in multiple mode', () => {
    const { elements, key, getValue } = setup({ params: { multiple: true } })
    elements.docs.focus()
    key('docs', ' ')
    key('docs', 'ArrowDown', { shiftKey: true })
    expect(getValue()).toEqual(['docs', 'reports'])
  })

  it('with cascade, checking a parent checks its descendants and reports the changes', () => {
    const { elements, key, getValue, controller } = setup({
      params: { multiple: true, cascade: true },
      expanded: ['reports'],
    })
    elements.reports.focus()
    key('reports', ' ')
    expect((getValue() as string[]).toSorted()).toEqual(['q3', 'q4', 'reports'])
    expect(controller.getItemInfo('q3', 2).checked).toBe('checked')
  })

  it('projects the cascade value for the form in the cascadeValue form', () => {
    const { controller } = setup({
      params: { multiple: true, cascade: true, cascadeValue: 'leaves' },
      value: ['reports'],
    })
    expect(controller.getFormValue()).toEqual(['q3', 'q4'])
  })

  it('typeahead focuses the next visible item whose text starts with the typed character', () => {
    const { elements, key } = setup()
    elements.docs.focus()
    key('docs', 'r')
    expect(document.activeElement).toBe(elements.reports)
  })

  it('announces expand and selection through the status region when the texts are set', () => {
    const { elements, key, status, params } = setup()
    params.labels = { ...DEFAULT_TREE_LABELS, expanded: '{name} open', selected: '{name} picked' }
    elements.docs.focus()
    key('docs', 'ArrowRight')
    expect(status.textContent?.replace(/⁠/g, '')).toBe('Docs open')
    key('docs', 'Enter')
    expect(status.textContent?.replace(/⁠/g, '')).toBe('Docs picked')
  })

  it('loads the children of an unloaded parent, aborts on collapse, and reports a failure', async () => {
    let resolve!: (children: string[]) => void
    const signals: AbortSignal[] = []
    const onLoadChildrenError = vi.fn()
    const loadChildren = vi.fn((_item: string, { signal }: { signal: AbortSignal }) => {
      signals.push(signal)
      return new Promise<string[]>((done) => {
        resolve = done
      })
    })
    const { controller, getExpanded } = setup({
      params: {
        getItemChildren: (item: string) => (item === 'reports' ? null : CHILDREN[item]),
        loadChildren,
        onLoadChildrenError,
      },
    })
    controller.setExpanded('reports', true, 'pointer', undefined)
    expect(loadChildren).toHaveBeenCalledTimes(1)
    expect(controller.getItemInfo('reports', 1).loading).toBe(true)
    controller.setExpanded('reports', false, 'pointer', undefined)
    expect(signals[0].aborted).toBe(true)

    controller.setExpanded('reports', true, 'pointer', undefined)
    resolve(['q3', 'q4'])
    await Promise.resolve()
    await Promise.resolve()
    expect(getExpanded()).toEqual(['reports'])
  })

  it.each([
    { reason: 'keyboard', expands: false },
    { reason: 'none', expands: true },
  ] as const)('rechecks disabled after a $reason load', async ({ reason, expands }) => {
    const { controller, params, getExpanded } = setup({
      params: {
        getItemChildren: (item: string) => (item === 'reports' ? null : CHILDREN[item]),
        loadChildren: async () => ['q3', 'q4'],
      },
    })
    controller.setExpanded('reports', true, reason, undefined)
    expect(controller.getItemInfo('reports', 1).loading).toBe(true)
    params.disabled = true
    await Promise.resolve()
    await Promise.resolve()
    expect(getExpanded()).toEqual(expands ? ['reports'] : [])
    expect(controller.getItemInfo('reports', 1).loading).toBe(false)
    params.disabled = false
    controller.setExpanded('reports', true, 'keyboard', undefined)
    expect(getExpanded()).toEqual(['reports'])
  })

  it('cancels every matching request when the item comparer changes before collapse', async () => {
    const signals: AbortSignal[] = []
    const { controller, params, getExpanded } = setup({
      params: {
        items: ['reports'],
        getItemChildren: () => null,
        itemToStringLabel: String,
        loadChildren: async (_item: string, { signal }: { signal: AbortSignal }) => {
          signals.push(signal)
          return ['q3']
        },
      },
    })
    controller.setExpanded('reports', true, 'keyboard', undefined)
    params.items = ['REPORTS']
    controller.setExpanded('REPORTS', true, 'keyboard', undefined)
    expect(signals.map((signal) => signal.aborted)).toEqual([false, false])
    params.isItemEqualToValue = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
    controller.setExpanded('REPORTS', false, 'keyboard', undefined)
    expect(signals.map((signal) => signal.aborted)).toEqual([true, true])
    await Promise.resolve()
    await Promise.resolve()
    expect(getExpanded()).toEqual([])
  })

  it('keeps the replacement load started by an abort listener', async () => {
    const signals: AbortSignal[] = []
    const { controller, getExpanded } = setup({
      params: {
        getItemChildren: (item: string) => (item === 'reports' ? null : CHILDREN[item]),
        loadChildren: async (_item: string, { signal }: { signal: AbortSignal }) => {
          signals.push(signal)
          return ['q3', 'q4']
        },
      },
    })
    controller.setExpanded('reports', true, 'keyboard', undefined)
    signals[0].addEventListener('abort', () => {
      controller.setExpanded('reports', true, 'keyboard', undefined)
    })
    controller.setExpanded('reports', false, 'keyboard', undefined)
    expect(signals).toHaveLength(2)
    expect(signals[1].aborted).toBe(false)
    expect(controller.getItemInfo('reports', 1).loading).toBe(true)
    await Promise.resolve()
    await Promise.resolve()
    expect(getExpanded()).toEqual(['reports'])
  })

  it('drops the deferred child count announcement on disposal', async () => {
    vi.useFakeTimers()
    onTestFinished(() => void vi.useRealTimers())
    const { controller, getExpanded, status } = setup({
      params: {
        getItemChildren: (item: string) => (item === 'reports' ? null : CHILDREN[item]),
        loadChildren: async () => undefined,
        labels: { ...DEFAULT_TREE_LABELS, loaded: '{name} loaded' },
      },
    })
    controller.setExpanded('reports', true, 'keyboard', undefined)
    await Promise.resolve()
    await Promise.resolve()
    expect(getExpanded()).toEqual(['reports'])
    const before = status.textContent
    expect(before).not.toContain('loaded')
    controller.dispose()
    vi.runAllTimers()
    expect(status.textContent).toBe(before)
  })

  it('does not expand when disposed after the load settles but before the expansion commits', async () => {
    const { controller, getExpanded } = setup({
      params: {
        getItemChildren: (item: string) => (item === 'reports' ? null : CHILDREN[item]),
        loadChildren: async () => ['q3', 'q4'],
      },
    })
    controller.setExpanded('reports', true, 'keyboard', undefined)
    await Promise.resolve()
    expect(controller.getItemInfo('reports', 1).loading).toBe(false)
    expect(getExpanded()).toEqual([])
    controller.dispose()
    await Promise.resolve()
    expect(getExpanded()).toEqual([])
  })

  it('reports a keyboard move with Ctrl+X and Ctrl+V and refuses a move into its own subtree', () => {
    const onItemMove = vi.fn()
    const { elements, key, controller } = setup({
      params: { allowMove: true, onItemMove },
      expanded: ['docs'],
    })
    elements.docs.focus()
    key('docs', 'x', { ctrlKey: true })
    expect(controller.isMoving()).toBe(true)
    key('intro', 'v', { ctrlKey: true })
    expect(onItemMove).not.toHaveBeenCalled()
    key('readme', 'v', { ctrlKey: true })
    expect(onItemMove).toHaveBeenCalledTimes(1)
    expect(onItemMove.mock.calls[0][0]).toEqual({
      items: ['docs'],
      target: 'readme',
      position: 'after',
    })
    expect(onItemMove.mock.calls[0][1].reason).toBe('keyboard')
  })
})

describe('removal of the focused item', () => {
  function mountItems() {
    const params = { ...setup().params, items: undefined, getItemChildren: undefined }
    const root = document.createElement('div')
    document.body.append(root)
    const fresh = new TreeController(() => params)
    controllers.push(fresh)
    fresh.setRootElement(root)
    const mount = (value: string) => {
      const element = document.createElement('div')
      element.tabIndex = -1
      root.append(element)
      const meta: TreeItemMeta = {
        value,
        parent: null,
        disabled: false,
        selectable: undefined,
        expandable: false,
        hasGroup: false,
        active: false,
        getText: () => NAMES[value],
      }
      const unregister = fresh.registerItem(element, () => meta)
      return {
        element,
        unmount() {
          unregister()
          element.remove()
        },
      }
    }
    return { controller: fresh, mount }
  }

  it('resolves the tab stop after every unregister of the commit, against the items before it', async () => {
    const { controller, mount } = mountItems()
    mount('docs')
    const reports = mount('reports')
    const readme = mount('readme')
    reports.element.focus()
    controller.onItemFocus(reports.element)
    expect(controller.getItemInfo('reports', 1).tabStop).toBe(true)

    // A renderer that unregisters a later sibling first, and reads the tree between unregisters.
    readme.unmount()
    controller.getRows()
    reports.unmount()
    controller.getRows()
    mount('readme')
    await Promise.resolve()

    expect(controller.getItemInfo('readme', 1).tabStop).toBe(true)
    expect(controller.getItemInfo('docs', 1).tabStop).toBe(false)
  })
})

describe('typeahead text lookup', () => {
  function mountTree(params: Partial<TreeControllerParams>) {
    const full = {
      ...setup().params,
      isItemEqualToValue: defaultItemEquality,
      getItemChildren: undefined,
      itemToStringLabel: undefined,
      ...params,
    }
    const root = document.createElement('div')
    document.body.append(root)
    const fresh = new TreeController(() => full)
    controllers.push(fresh)
    fresh.setRootElement(root)
    let reads = 0
    const mount = (value: unknown, text: string) => {
      const element = document.createElement('div')
      element.tabIndex = -1
      root.append(element)
      const meta: TreeItemMeta = {
        value,
        parent: null,
        disabled: false,
        selectable: undefined,
        expandable: false,
        hasGroup: false,
        active: false,
        getText: () => text,
      }
      const unregister = fresh.registerItem(element, () => {
        reads += 1
        return meta
      })
      return {
        element,
        unmount() {
          unregister()
          element.remove()
        },
      }
    }
    const press = (from: HTMLElement, key: string) => {
      from.focus()
      fresh.onKeyDown({
        key,
        shiftKey: false,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        target: from,
        preventDefault() {},
        stopPropagation() {},
      })
    }
    return { controller: fresh, mount, press, reads: () => reads }
  }

  it.each([
    { name: 'all rows mounted', mounted: 200 },
    { name: 'most rows not mounted', mounted: 20 },
  ])('reads each item a bounded number of times per key: $name', ({ mounted }) => {
    const leaves = Array.from({ length: 199 }, (_, i) => `leaf${i}`)
    const tree = mountTree({
      items: ['top'],
      getItemChildren: (item: string) => (item === 'top' ? leaves : undefined),
      getExpanded: () => ['top'],
      itemToStringLabel: (item: string) => item,
    })
    const items = ['top', ...leaves].slice(0, mounted).map((value) => tree.mount(value, value))
    expect(tree.controller.getRows()).toHaveLength(200)
    const before = tree.reads()
    tree.press(items[0].element, 'l')
    expect(document.activeElement).toBe(items[1].element)
    expect(tree.reads() - before).toBeLessThan(mounted * 20)
  })

  it('reads the text of the first mounted item of two with one value', () => {
    const tree = mountTree({ items: ['start', 'twin'] })
    const start = tree.mount('start', 'Start')
    const detached = tree.mount('twin', 'Alpha')
    const first = tree.mount('twin', 'Bravo')
    tree.mount('twin', 'Charlie')
    detached.element.remove()
    tree.press(start.element, 'a')
    tree.press(start.element, 'c')
    expect(document.activeElement).toBe(start.element)
    tree.press(start.element, 'b')
    expect(document.activeElement).toBe(first.element)
  })

  it('follows items added and removed between two keys', () => {
    vi.useFakeTimers()
    onTestFinished(() => void vi.useRealTimers())
    const tree = mountTree({ items: undefined })
    const start = tree.mount('start', 'Start')
    const one = tree.mount('one', 'Alpha')
    tree.press(start.element, 'a')
    expect(document.activeElement).toBe(one.element)
    one.unmount()
    const renamed = tree.mount('one', 'Bravo')
    const two = tree.mount('two', 'Avocado')
    vi.advanceTimersByTime(1000)
    tree.press(start.element, 'b')
    expect(document.activeElement).toBe(renamed.element)
    vi.advanceTimersByTime(1000)
    tree.press(start.element, 'a')
    expect(document.activeElement).toBe(two.element)
  })

  it('keeps 0 and -0 apart', () => {
    const tree = mountTree({ items: ['start', 0, -0] })
    const start = tree.mount('start', 'Start')
    tree.mount(0, 'Zero')
    const minus = tree.mount(-0, 'Minus')
    tree.press(start.element, 'm')
    expect(document.activeElement).toBe(minus.element)
  })

  it('finds the text through a custom comparer', () => {
    const tree = mountTree({
      items: [{ id: 1 }, { id: 2 }],
      isItemEqualToValue: (a: { id: number }, b: { id: number }) => a.id === b.id,
    })
    const start = tree.mount({ id: 1 }, 'Start')
    const other = tree.mount({ id: 2 }, 'Other')
    tree.press(start.element, 'o')
    expect(document.activeElement).toBe(other.element)
  })
})

const spyChildren = () => vi.fn((item: string) => CHILDREN[item])

describe('modelScope', () => {
  it("with 'open', asks for the children of the open items only", () => {
    const getItemChildren = spyChildren()
    const { controller, elements, key, rows } = setup({
      params: {
        modelScope: 'open',
        isItemBranch: (item: string) => item in CHILDREN,
        getItemChildren,
      },
      expanded: ['docs'],
    })
    expect(rows()).toEqual(['docs', 'intro', 'api', 'reports', 'readme'])
    expect(getItemChildren.mock.calls.map(([item]) => item).toSorted()).toEqual(['docs'])
    elements.docs.focus()
    key('docs', 'ArrowDown')
    key('intro', 'ArrowDown')
    expect(document.activeElement).toBe(elements.api)
    getItemChildren.mockClear()
    key('api', 'ArrowRight')
    expect(rows()).toEqual(['docs', 'intro', 'api', 'tree', 'select', 'reports', 'readme'])
    expect(getItemChildren.mock.calls.map(([item]) => item).toSorted()).toEqual(['api', 'docs'])
    expect(controller.getItemInfo('q3', 1).known).toBe(false)
  })

  it("with 'open', a closed parent is still a branch with aria-expanded false", () => {
    const { controller } = setup({
      params: { modelScope: 'open', isItemBranch: (item: string) => item in CHILDREN },
    })
    const info = controller.getItemInfo('reports', 1)
    expect(info).toMatchObject({ branch: true, expanded: false })
    expect(controller.getItemInfo('readme', 1).branch).toBe(false)
    const props = getTreeItemProps({
      controller,
      id: 'reports',
      info,
      cascade: false,
      active: false,
      labelledBy: undefined,
      virtualFocus: false,
    })
    expect(props['aria-expanded']).toBe(false)
  })

  it("with 'open', a filter query builds every item", () => {
    const getItemChildren = spyChildren()
    const { controller } = setup({
      params: {
        modelScope: 'open',
        isItemBranch: (item: string) => item in CHILDREN,
        getItemChildren,
        getFilter: () => ({ query: 'q', match: (text: string) => text.startsWith('Q') }),
      },
    })
    expect(controller.getRows().map((row) => row.value)).toEqual(['reports', 'q3', 'q4'])
    expect(new Set(getItemChildren.mock.calls.map(([item]) => item))).toEqual(
      new Set(Object.keys(NAMES)),
    )
  })

  it('by default asks for the children of every item, open or not', () => {
    const getItemChildren = spyChildren()
    const { rows } = setup({ params: { getItemChildren } })
    expect(rows()).toEqual(['docs', 'reports', 'readme'])
    expect(getItemChildren).toHaveBeenCalledWith('api')
    expect(getItemChildren).toHaveBeenCalledWith('q3')
  })
})

describe('props', () => {
  it('getTreeRootProps gives the tree role and the flags', () => {
    const { controller } = setup()
    const props = getTreeRootProps({
      controller,
      id: 'files',
      labelledBy: undefined,
      multiple: true,
      orientation: 'vertical',
      disabled: false,
      required: true,
      validateOnBlur: false,
      value: [],
      setFieldTouched: () => {},
      setFieldFocused: () => {},
      commitValidation: () => {},
    })
    expect(props).toMatchObject({
      id: 'files',
      role: 'tree',
      'aria-multiselectable': true,
      'aria-required': true,
    })
  })

  it('getTreeItemProps gives a roving tabindex, or none under virtual focus', () => {
    const { controller } = setup()
    const info = controller.getItemInfo('docs', 1)
    const roving = getTreeItemProps({
      controller,
      id: 'docs',
      info,
      cascade: false,
      active: false,
      labelledBy: 'docs-content',
      virtualFocus: false,
    })
    expect(roving).toMatchObject({
      role: 'treeitem',
      tabIndex: 0,
      'aria-level': 1,
      'aria-expanded': false,
      'aria-selected': false,
      'aria-labelledby': 'docs-content',
    })
    const virtual = getTreeItemProps({
      controller,
      id: 'docs',
      info,
      cascade: false,
      active: false,
      labelledBy: undefined,
      virtualFocus: true,
    })
    expect(virtual.tabIndex).toBe(undefined)
  })

  it('getTreeHiddenInputs gives one entry per value when multiple and named', () => {
    const hidden = getTreeHiddenInputs({
      value: ['q3', 'q4'],
      multiple: true,
      name: 'file',
      id: 'tree',
      required: false,
      itemToStringValue: undefined,
    })
    expect(hidden.entries.map((entry) => entry.value)).toEqual(['q3', 'q4'])
  })

  it('createTreeChangeDetails maps a press to the given reason and carries the item', () => {
    const details = createTreeChangeDetails(
      'pointer',
      new MouseEvent('click'),
      { item: 'q3' },
      'item-press',
    )
    expect(details.reason).toBe('item-press')
    expect((details as any).item).toBe('q3')
    const plain = createTreeChangeDetails('keyboard', new KeyboardEvent('keydown'), { item: 'q3' })
    expect(plain.reason).toBe('keyboard')
  })
})

describe('Tree pending interactions', () => {
  it.each([
    { option: 'readOnly', change: { readOnly: true } },
    { option: 'disabled', change: { disabled: true } },
    { option: 'allowMove', change: { allowMove: false } },
  ])('rechecks $option before completing a keyboard move', ({ change }) => {
    const onItemMove = vi.fn()
    const { controller, key, params, status } = setup({ params: { allowMove: true, onItemMove } })
    key('readme', 'x', { ctrlKey: true })
    expect(controller.isMoving()).toBe(true)
    const cut = status.textContent

    Object.assign(params, change)
    expect(controller.completeMove('docs', 'inside')).toBe(false)
    expect(onItemMove).not.toHaveBeenCalled()
    expect(status.textContent).toBe(cut)
  })

  it('ends a drag when the tree becomes read-only before dragend', () => {
    const { controller, elements, params } = setup({ params: { allowMove: true } })
    const handlers = () => controller.getContentDragProps(() => elements.readme)
    handlers().onDragStart(new Event('dragstart'))
    expect(controller.isMoving()).toBe(true)
    params.readOnly = true
    handlers().onDragEnd?.()
    expect(controller.isMoving()).toBe(false)
  })

  it('cancels drag expansion when the pointer enters a rejected part of the same row', () => {
    vi.useFakeTimers()
    onTestFinished(() => void vi.useRealTimers())
    const { controller, elements, getExpanded } = setup({
      params: { allowMove: true, canMove: ({ position }) => position === 'inside' },
    })
    const { docs, readme } = elements
    vi.spyOn(docs, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 40))
    controller.getContentDragProps(() => readme).onDragStart(new Event('dragstart'))
    const target = controller.getContentDragProps(() => docs)
    const over = (clientY: number) =>
      target.onDragOver({
        currentTarget: docs,
        nativeEvent: new MouseEvent('dragover', { clientY }),
      })

    over(20)
    expect(controller.getItemInfo('docs', 1).dropTarget).toBe('inside')
    over(1)
    expect(controller.getItemInfo('docs', 1).dropTarget).toBeNull()
    vi.advanceTimersByTime(800)
    expect(getExpanded()).toEqual([])

    over(20)
    vi.advanceTimersByTime(800)
    expect(getExpanded()).toEqual(['docs'])
  })

  it.each([
    { open: ['docs'], expected: [] },
    { open: [], expected: ['docs'] },
  ])(
    'counts only accepted sibling expansions with $open already open',
    async ({ open, expected }) => {
      const { params, key, status, getExpanded } = setup({
        expanded: open,
        params: {
          getItemChildren: (item: string) => (item === 'reports' ? null : CHILDREN[item]),
          loadChildren: async () => ['q3'],
          labels: { ...DEFAULT_TREE_LABELS, expandedSiblings: 'Expanded: {count}' },
        },
      })
      const commit = params.commitExpanded
      params.commitExpanded = vi.fn<typeof commit>((next, ...args) =>
        next.includes('reports') ? false : commit(next, ...args),
      )
      key('docs', '*')
      await vi.waitFor(() =>
        expect(params.commitExpanded).toHaveBeenCalledTimes(expected.length + 1),
      )
      expect(getExpanded()).toEqual([...open, ...expected])
      if (expected.length) expect(status.textContent).toBe('Expanded: 1')
      else expect(status.textContent).not.toContain('Expanded:')
    },
  )
})
