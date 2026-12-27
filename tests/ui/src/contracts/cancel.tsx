import { createRenderer } from '#test-utils'
import { screen, waitFor } from '@mui/internal-test-utils'
import { expect, it, vi } from 'vitest'
import { perform } from '../neutral/timing'
import { changeContract } from './change'

const { render } = createRenderer()

export function cancelContract(id: string, P: any) {
  changeContract(id, P, true)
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
