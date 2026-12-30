import { describe, expect, it } from 'vitest'
import { Menu } from '@base-ui/react/menu'
import { createRenderer } from '#test-utils'
import { screen, waitFor } from '@mui/internal-test-utils'

function Actions(props: { list: boolean; label: string }) {
  const item = <Menu.Item>Rename</Menu.Item>
  return (
    <Menu.Root defaultOpen>
      <Menu.Trigger>Actions</Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner>
          <Menu.Popup aria-label={props.list ? undefined : props.label}>
            {props.list ? <Menu.List aria-label={props.label}>{item}</Menu.List> : item}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}

describe('Menu accessible name', () => {
  const { render } = createRenderer()

  it.each([
    { name: 'Popup', list: false },
    { name: 'List', list: true },
  ])('restores the trigger name on $name when the label becomes blank', async ({ list }) => {
    const { setProps } = await render(<Actions list={list} label="Commands" />)
    const menu = await screen.findByRole('menu')
    expect(menu).toHaveAccessibleName('Commands')
    await setProps({ label: '   ' })
    await waitFor(() => expect(menu).toHaveAccessibleName('Actions'))
    await setProps({ label: 'Options' })
    await waitFor(() => expect(menu).toHaveAccessibleName('Options'))
  })
})
