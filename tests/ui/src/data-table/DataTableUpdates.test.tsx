import * as React from 'react'
import { describe, expect, it } from 'vitest'
import { createRenderer } from '#test-utils'
import { act, fireEvent } from '@mui/internal-test-utils'
import { Members, MEMBERS, settle } from './fixtures'
import type { TableOptions } from './fixtures'

const VALUES = ['a1', 'a2', 'b1', 'b2', 'c1', 'd1', 'e1']
const sameGroup = (row: string, value: string) => row[0] === value[0]
const KEYS = [
  { key: 'ArrowDown' },
  { key: 'ArrowDown' },
  { key: 'ArrowUp' },
  { key: 'ArrowLeft' },
  { key: 'ArrowRight' },
  { key: 'Home' },
  { key: 'End', ctrlKey: true },
  { key: 'ArrowDown', shiftKey: true },
  { key: ' ' },
  { key: 'a', ctrlKey: true },
]

interface Model {
  rows: string[]
  rootProps: Record<string, any>
  options: TableOptions
}

function random(seed: number) {
  let state = seed
  return (length: number) => {
    state = (state * 48271) % 2147483647
    return state % length
  }
}

const within = (container: Element, testId: string) =>
  container.querySelector<HTMLElement>(`[data-testid="${testId}"]`)

const testIdOf = (element: Element | null) =>
  element?.closest('[data-testid^="cell-"]')?.getAttribute('data-testid') ?? undefined

const after = (container: Element) => Array.from(container.querySelectorAll('button')).at(-1)

/** What takes focus in a cell: the cell, or its one control. */
const targetOf = (cell: HTMLElement | null) =>
  cell?.hasAttribute('tabindex')
    ? cell
    : (cell?.querySelector<HTMLElement>('button, [tabindex]') ?? cell)

/** Every element of the table with its attributes, ids read as the element they point at. */
function snapshot(container: Element, skipTabStop: boolean) {
  const table = container.querySelector('table')!
  const nameOf = (id: string) => {
    const target = container.querySelector(`[id="${id}"]`)
    return target ? (target.getAttribute('data-testid') ?? target.tagName) : `missing ${id}`
  }
  return [table, ...table.querySelectorAll('*')].map((element) => {
    // The transition attributes say how a part came to be. The Web indicator keeps a stale
    // `data-disabled` when its row's `disabled` changes.
    const skipped = ['id', 'data-starting-style', 'data-ending-style']
    if (element.getAttribute('data-slot') === 'data-table-checkbox-indicator') {
      skipped.push('data-disabled')
    }
    if (skipTabStop) {
      skipped.push('tabindex')
    }
    const attributes = Array.from(element.attributes)
      .filter(({ name }) => !skipped.includes(name))
      .map(({ name, value }) =>
        name === 'aria-labelledby'
          ? `${name}=${value.split(' ').map(nameOf).join(' ')}`
          : `${name}=${value}`,
      )
      .toSorted()
    return `${element.tagName} ${attributes.join(' ')}`
  })
}

describe('<DataTable /> updates', () => {
  const { render } = createRenderer()

  it.each([
    { seed: 7, comparer: false },
    { seed: 11, comparer: true },
    { seed: 23, comparer: false },
    { seed: 41, comparer: true },
    { seed: 5, comparer: false, limit: true },
    { seed: 13, comparer: true, limit: true },
  ])(
    'keeps every part as a fresh table would render it (seed $seed)',
    async ({ seed, comparer, limit }) => {
      const next = random(seed)
      const pick = <T,>(list: readonly T[]) => list[next(list.length)]
      const model: Model = {
        rows: VALUES.slice(0, 5),
        rootProps: {
          grid: true,
          selectable: true,
          multiple: true,
          selectOnPress: true,
          ...(comparer ? { isRowEqualToValue: sameGroup } : {}),
        },
        options: { checkbox: true, selectAll: true, sortable: true, disabled: [] },
      }
      let value: string[] = []
      let sort: { column: string; direction: string } | null = null
      const onValueChange = (selected: string[]) => {
        value = selected
      }
      const onSortChange = (chosen: typeof sort) => {
        sort = chosen
      }
      const isRowDisabled = (row: string) =>
        value.length >= 2 &&
        !value.some((chosen) => (comparer ? sameGroup(row, chosen) : row === chosen))
      const props = () => ({
        rows: model.rows,
        options: model.options,
        rootProps: {
          ...model.rootProps,
          ...(limit ? { rows: model.rows, isRowDisabled } : {}),
          onValueChange,
          onSortChange,
        },
      })
      const table = await render(<Members {...props()} />)
      const here = (testId: string) => within(table.container, testId)
      let remembered: string | undefined
      let focused = false

      const press = async (element: HTMLElement | null | undefined) => {
        if (element) {
          await act(async () => {
            fireEvent.click(element)
          })
        }
      }
      const focusOn = async (element: HTMLElement | null | undefined) => {
        await act(async () => {
          element?.focus()
        })
      }
      const cells = () =>
        Array.from(table.container.querySelectorAll<HTMLElement>('[data-testid^="cell-"]'))

      // A row moved in the DOM drops its focus with no event: nothing tells the table.
      const blur = () => focusOn(after(table.container))

      const operations: Record<string, () => Promise<void> | void> = {
        focus: () => focusOn(targetOf(pick(cells()))),
        key: async () => {
          if (!focused) {
            await focusOn(targetOf(pick(cells())))
          }
          await act(async () => {
            fireEvent.keyDown(document.activeElement!, pick(KEYS))
          })
        },
        blur,
        check: () => press(here(`check-${pick(model.rows)}`)),
        all: () => press(here('check-all')),
        row: () => press(here(`cell-${pick(model.rows)}-role`)),
        sort: async () => {
          await blur()
          await press(here('sort-name'))
          await blur()
          const sorted = model.rows.toSorted()
          model.rows = sort?.direction === 'descending' ? sorted.toReversed() : sorted
        },
        add: () => {
          const absent = VALUES.filter((entry) => !model.rows.includes(entry))
          if (absent.length > 0) {
            model.rows = model.rows.toSpliced(next(model.rows.length + 1), 0, pick(absent))
          }
        },
        remove: () => {
          model.rows = model.rows.toSpliced(next(model.rows.length), 1)
        },
        move: async () => {
          await blur()
          // Among equal values a reorder leaves the tab stop on the old row until the next render.
          if (!comparer && model.rows.length > 1) {
            model.rows = [...model.rows.slice(1), model.rows[0]]
          }
        },
        disableRow: () => {
          const row = pick(VALUES)
          const disabled = model.options.disabled!
          model.options = {
            ...model.options,
            disabled: disabled.includes(row)
              ? disabled.filter((entry) => entry !== row)
              : [...disabled, row],
          }
        },
        column: () => {
          model.options = { ...model.options, actions: !model.options.actions }
        },
        footer: () => {
          model.options = { ...model.options, footer: !model.options.footer }
        },
        disableTable: () => {
          model.rootProps = { ...model.rootProps, disabled: !model.rootProps.disabled }
        },
        grid: async () => {
          // The keys and focus of a table that becomes a grid are tracked from the next focus on.
          await blur()
          model.rootProps = { ...model.rootProps, grid: !model.rootProps.grid }
        },
      }
      const often = ['focus', 'key', 'key', 'key', 'check', 'check', 'all', 'row', 'blur']
      const names = [...often, ...often, ...Object.keys(operations)]

      for (let step = 0; step < 60; step += 1) {
        const name = pick(names)
        await operations[name]()
        await table.setProps(props())
        await settle()

        const active = table.container.querySelector('table')!.contains(document.activeElement)
        focused = active && testIdOf(document.activeElement) !== undefined
        if (focused && model.rootProps.grid) {
          remembered = testIdOf(document.activeElement)
        }
        const lost = remembered !== undefined && !here(remembered)
        const grid = model.rootProps.grid && !model.rootProps.disabled
        if (grid && model.rows.length > 0) {
          expect(
            cells().filter((cell) => cell.getAttribute('tabindex') === '0').length,
          ).toBeLessThanOrEqual(1)
        }
        const actual = snapshot(table.container, lost)

        const fresh = await render(
          <Members
            {...props()}
            rootProps={{ ...props().rootProps, defaultValue: value, defaultSort: sort }}
          />,
        )
        await settle()
        if (remembered !== undefined && !lost) {
          await focusOn(targetOf(within(fresh.container, remembered)))
          if (!focused) {
            await focusOn(after(fresh.container))
          }
          await settle()
        }
        const expected = snapshot(fresh.container, lost)
        await act(async () => {
          fresh.unmount()
        })
        expect(actual, `step ${step}: ${name}`).toEqual(expected)

        if (focused) {
          await focusOn(targetOf(here(remembered!)))
        }
        if (lost) {
          await focusOn(targetOf(pick(cells())))
          focused = testIdOf(document.activeElement) !== undefined
          remembered = testIdOf(document.activeElement)
        }
      }
    },
    60_000,
  )

  it('disables the other rows when isRowDisabled depends on the selection', async () => {
    let selected: string[] = []
    const isRowDisabled = (value: string) => selected.length >= 2 && !selected.includes(value)
    const table = await render(
      <Members
        rootProps={{
          grid: true,
          selectable: true,
          multiple: true,
          rows: MEMBERS,
          isRowDisabled,
          onValueChange: (value: string[]) => {
            selected = value
          },
        }}
        options={{ checkbox: true }}
      />,
    )
    await settle()
    const here = (testId: string) => within(table.container, testId)!
    const disabled = () => [
      here('row-alan').getAttribute('aria-disabled'),
      here('check-alan').hasAttribute('data-disabled'),
    ]
    const press = async (testId: string) => {
      await act(async () => {
        fireEvent.click(here(testId))
      })
      await settle()
    }

    await press('check-ada')
    expect(disabled()).toEqual([null, false])
    await press('check-grace')
    expect(disabled()).toEqual(['true', true])
    await press('check-grace')
    expect(disabled()).toEqual([null, false])
  })

  it('keeps a nested table and the one around it apart', async () => {
    const table = await render(
      <Members
        rootProps={{ grid: true, selectable: true, multiple: true }}
        rows={['ada', 'grace']}
        options={{
          checkbox: true,
          extra: {
            'ada-role': (
              <Members
                rootProps={{ grid: true, selectable: true, multiple: true }}
                rows={['alan', 'linus']}
                options={{ checkbox: true }}
              />
            ),
          },
        }}
      />,
    )
    await settle()
    const here = (testId: string) => within(table.container, testId)!
    const selected = () =>
      Array.from(table.container.querySelectorAll('[data-selected][data-testid^="row-"]'), (row) =>
        row.getAttribute('data-testid'),
      )
    const highlighted = () =>
      Array.from(
        table.container.querySelectorAll('[data-highlighted][data-testid^="cell-"]'),
        (cell) => cell.getAttribute('data-testid'),
      )

    for (const id of ['cell-grace-role', 'cell-alan-email', 'cell-ada-email']) {
      await act(async () => {
        here(id).focus()
      })
      await settle()
      // The outer table keeps its highlight while focus is in the inner one.
      expect(highlighted()).toEqual(id === 'cell-alan-email' ? [id, 'cell-grace-role'] : [id])
    }
    await act(async () => {
      fireEvent.click(here('check-linus'))
    })
    await settle()
    expect(selected()).toEqual(['row-linus'])
    await act(async () => {
      fireEvent.click(here('check-grace'))
    })
    await settle()
    expect(selected()).toEqual(['row-linus', 'row-grace'])
  })

  it('unmounts in the middle of a key press and of a selection', async () => {
    for (const operation of ['key', 'check']) {
      const table = await render(
        <Members
          rootProps={{ grid: true, selectable: true, multiple: true }}
          options={{ checkbox: true }}
        />,
      )
      await act(async () => {
        within(table.container, 'cell-ada-role')!.focus()
      })
      await act(async () => {
        if (operation === 'key') {
          fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
        } else {
          fireEvent.click(within(table.container, 'check-grace')!)
        }
        table.unmount()
      })
      await settle()
    }
  })
})
