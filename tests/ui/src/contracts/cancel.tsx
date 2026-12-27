import { createRenderer } from '#test-utils'
import { fireEvent, screen, waitFor } from '@mui/internal-test-utils'
import { expect, it, vi } from 'vitest'
import { message, Thread } from '../message-thread/fixtures'
import { perform, settle } from '../neutral/timing'
import { Shell } from '../sidebar/fixtures'
import { TransferFixture } from '../transfer-list/fixtures'
import reasons from '../../../../scripts/ui/reports/contract-reasons.json'
import { createChangeEventDetails } from '../../../../packages/ui-core/src/events'
import { changeContract, instance } from './change'

const { render } = createRenderer()

export function cancelContract(id: string, P: any) {
  changeContract(id, P, true)
  if (id === 'message-thread') branches()
  if (id === 'sidebar') sections()
  if (id === 'transfer-list' || id === 'menu') query(id, P)
  if (id !== 'menu') return
  it('menu keeps focus inside a submenu that refused keyboard dismissal', async () => {
    const close = vi.fn((open: boolean, details: any) => {
      if (!open) details.cancel()
    })
    const { user } = await render(
      <P.Root defaultOpen>
        <P.Trigger>Actions</P.Trigger>
        <P.Portal>
          <P.Positioner>
            <P.Popup>
              <P.List>
                <P.SubmenuRoot onOpenChange={close}>
                  <P.SubmenuTrigger>Move to</P.SubmenuTrigger>
                  <P.Portal>
                    <P.Positioner>
                      <P.Popup>
                        <P.List>
                          <P.Item>Archive</P.Item>
                        </P.List>
                      </P.Popup>
                    </P.Positioner>
                  </P.Portal>
                </P.SubmenuRoot>
              </P.List>
            </P.Popup>
          </P.Positioner>
        </P.Portal>
      </P.Root>,
    )
    await perform(() => screen.getByRole('menuitem', { name: 'Move to' }).focus())
    await user.keyboard('{ArrowRight}')
    const child = await screen.findByRole('menuitem', { name: 'Archive' })
    await waitFor(() => expect(child).toHaveFocus())
    await user.keyboard('{ArrowLeft}')
    expect(close).toHaveBeenLastCalledWith(
      false,
      expect.objectContaining({ reason: 'list-navigation' }),
    )
    expect(child).toHaveFocus()
  })
}

function branches() {
  it('message-thread retains the current branch when navigation is canceled', async () => {
    const onBranchChange = vi.fn((_, details) => details.cancel())
    const branches = { defaultBranch: 1, branchCount: 3, onBranchChange }
    await render(<Thread messages={[message('a', { branches })]} />)
    const count = screen.getByTestId('count-a')
    const before = count.textContent
    for (const reason of reasons['message-thread']['Branches.onBranchChange']) {
      const button = screen.getByTestId(reason.replace('-press', '-a'))
      await perform(() => button.focus())
      await fireEvent.click(button)
      expect(onBranchChange.mock.calls.at(-1)?.[1].reason).toBe(reason)
      expect(count.textContent).toBe(before)
      expect(button).toHaveFocus()
    }
  })
}

function query(id: 'transfer-list' | 'menu', P: any) {
  it(`${id} retains a canceled filter and its active input`, async () => {
    const onValueChange = vi.fn((_, details) => details.cancel())
    const props = { defaultValue: 're', onValueChange }
    function Page({ open }: { open: boolean }) {
      if (id === 'transfer-list') return <TransferFixture filters sourceFilterProps={props} />
      return (
        <P.FilterProvider {...props}>
          <P.Root open={open}>
            <P.Trigger>Actions</P.Trigger>
            <P.Positioner>
              <P.Popup>
                <P.Input aria-label="Filter actions" data-testid="filter-source" />
                <P.Clear data-testid="clear">Clear</P.Clear>
                <P.List>
                  <P.Item>Rename</P.Item>
                </P.List>
              </P.Popup>
            </P.Positioner>
          </P.Root>
        </P.FilterProvider>
      )
    }
    const { setProps } = await render(<Page open />)
    const input = () => screen.getByTestId('filter-source') as HTMLInputElement
    await perform(() => input().focus())
    expect(input().value).toBe('re')
    const expected =
      id === 'menu'
        ? reasons.menu['FilterProvider.onValueChange']
        : reasons['transfer-list']['Filter.onValueChange']
    for (const reason of expected) {
      onValueChange.mockClear()
      if (reason === 'none') {
        const handle = instance(id).state.box.filters.source
        await perform(() => handle.setQuery('rear', createChangeEventDetails(reason)))
      } else if (reason === 'popup-close') {
        await setProps({ open: false })
        await waitFor(() => expect(onValueChange).toHaveBeenCalledOnce())
        await setProps({ open: true })
      } else if (reason === 'clear-press') await fireEvent.click(screen.getByTestId('clear'))
      else if (reason === 'input-clear' && id === 'transfer-list')
        await fireEvent.keyDown(input(), { key: 'Escape' })
      else
        await fireEvent.input(input(), {
          target: { value: reason === 'input-clear' ? '' : 'rear' },
        })
      await settle()
      expect(onValueChange.mock.calls[0]?.[1].reason).toBe(reason)
      expect(input().value, reason).toBe('re')
      if (reason !== 'popup-close') expect(input()).toHaveFocus()
    }
  })
}

function sections() {
  it('sidebar keeps its group and menu item open state on canceled changes', async () => {
    const onOpenChange = vi.fn((_, details) => details.cancel())
    const props = { onOpenChange }
    await render(
      <form>
        <Shell groupProps={props} itemProps={props} submenuItemProps={props} />
      </form>,
    )
    const form = document.querySelector('form')!
    const trigger = screen.getByTestId('group-trigger')
    await perform(() => trigger.focus())
    for (const [part, name] of [
      ['Group', 'sidebar-group'],
      ['MenuItem', 'sidebar-menu-item'],
    ] as const) {
      const target = instance(name)
      const before = target.state.open
      const data = Array.from(new FormData(form))
      for (const reason of reasons.sidebar[`${part}.onOpenChange`]) {
        onOpenChange.mockClear()
        await perform(() =>
          target.api['~change']('open', !before, { reason, event: new Event('change') }),
        )
        await settle()
        expect(onOpenChange).toHaveBeenCalledOnce()
        expect(onOpenChange.mock.calls[0][1].reason).toBe(reason)
        expect(target.state.open).toBe(before)
        expect(Array.from(new FormData(form))).toEqual(data)
        expect(trigger).toHaveFocus()
      }
    }
  })
}
