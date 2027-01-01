import { describe, expect, it } from 'vitest'
import { Menu } from '@base-ui/react/menu'
import { createRenderer } from '#test-utils'
import { act, screen, waitFor } from '@mui/internal-test-utils'

function Actions(props: { external: boolean; action?: string }) {
  return (
    <Menu.FilterProvider defaultValue="ren" filter={props.external ? null : undefined}>
      <Menu.Root defaultOpen>
        <Menu.Trigger>Actions</Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner>
            <Menu.Popup>
              <Menu.Input aria-label="Filter actions" />
              <Menu.List>
                <Menu.Item>{props.action ?? 'Rename'}</Menu.Item>
                <Menu.Item>Delete</Menu.Item>
              </Menu.List>
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
    </Menu.FilterProvider>
  )
}

function Mixed(props: { filter?: 'parent' | 'child'; onClose?: () => void }) {
  const filterChild = props.filter === 'child'
  const child = (
    <Menu.SubmenuRoot
      onOpenChange={(open, details) => {
        if (open) return
        if (props.onClose) props.onClose()
        else details.cancel()
      }}
    >
      <Menu.SubmenuTrigger>Move to</Menu.SubmenuTrigger>
      <Menu.Portal>
        <Menu.Positioner>
          <Menu.Popup>
            {filterChild && <Menu.Input aria-label="Folders" />}
            <Menu.List>
              <Menu.Item>Archive</Menu.Item>
            </Menu.List>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.SubmenuRoot>
  )
  const parent = (
    <Menu.Root defaultOpen>
      <Menu.Trigger>Actions</Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner>
          <Menu.Popup>
            {props.filter === 'parent' && <Menu.Input aria-label="Actions" />}
            <Menu.List>
              {filterChild ? <Menu.FilterProvider>{child}</Menu.FilterProvider> : child}
              {!props.filter && <Menu.Item>Rename</Menu.Item>}
            </Menu.List>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
  return props.filter === 'parent' ? <Menu.FilterProvider>{parent}</Menu.FilterProvider> : parent
}

const deleteItem = () => screen.queryByRole('menuitem', { name: 'Delete' })

describe('Menu filtering', () => {
  const { render } = createRenderer()

  it.each([true, false])(
    'keeps focus in a submenu after a canceled close with child filtering %s',
    async (filterChild) => {
      const { user } = await render(<Mixed filter={filterChild ? 'child' : 'parent'} />)
      const trigger = screen.getByRole('menuitem', { name: 'Move to' })
      if (filterChild) await act(async () => trigger.focus())
      else {
        await waitFor(() => expect(screen.getByRole('searchbox')).toHaveFocus())
        await user.keyboard('{ArrowDown}')
      }
      await user.keyboard('{ArrowRight}')
      const child = filterChild
        ? screen.getByRole('searchbox', { name: 'Folders' })
        : screen.getByRole('menuitem', { name: 'Archive' })
      await waitFor(() => expect(child).toHaveFocus())
      await user.keyboard('{ArrowLeft}')
      expect(child).toHaveFocus()
    },
  )

  it.each([
    { key: '{ArrowLeft}', target: 'Rename' },
    { key: '{ArrowLeft}', target: 'Move to' },
    { key: '{Shift>}{Tab}{/Shift}', target: 'Rename' },
    { key: '{Shift>}{Tab}{/Shift}', target: 'Move to' },
  ])('leaves focus on $target when $key closes a submenu', async ({ key, target }) => {
    const { user } = await render(
      <Mixed
        onClose={() => {
          if (target === 'Rename') screen.getByRole('menuitem', { name: target }).focus()
        }}
      />,
    )
    const trigger = screen.getByRole('menuitem', { name: 'Move to' })
    await act(async () => trigger.focus())
    await user.keyboard('{ArrowRight}')
    const child = screen.getByRole('menuitem', { name: 'Archive' })
    await waitFor(() => expect(child).toHaveFocus())
    await user.keyboard(key)
    await waitFor(() => expect(screen.getAllByRole('menu')).toHaveLength(1))
    expect(screen.getByRole('menuitem', { name: target })).toHaveFocus()
  })

  it('filters a renamed action against the current query', async () => {
    const { setProps } = await render(<Actions external={false} action="Rename" />)
    const input = screen.getByRole('searchbox')
    await waitFor(() => expect(input).toHaveFocus())
    expect(screen.getByRole('menuitem', { name: 'Rename' })).toBeVisible()
    await setProps({ action: 'Archive' })
    await waitFor(() => expect(screen.queryByRole('menuitem')).toBeNull())
    expect(input).toHaveValue('ren')
  })

  it('switches filtering off and on with an open query', async () => {
    const { setProps } = await render(<Actions external={false} />)
    const input = screen.getByRole('searchbox')
    await waitFor(() => expect(input).toHaveFocus())
    expect(deleteItem()).toBe(null)
    await setProps({ external: true })
    await waitFor(() => expect(deleteItem()).not.toBe(null))
    await setProps({ external: false })
    await waitFor(() => expect(deleteItem()).toBe(null))
    expect(input).toHaveValue('ren')
    expect(input).toHaveFocus()
  })
})
