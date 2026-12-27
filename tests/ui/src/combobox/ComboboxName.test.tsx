import { expect, it } from 'vitest'
import { Combobox } from '@base-ui/react/combobox'
import { screen } from '@mui/internal-test-utils'
import { createRenderer } from '#test-utils'

const { render } = createRenderer()

it('keeps the wrapping label as the accessible name while browsing options', async () => {
  const { user } = await render(
    <Combobox.Root>
      <label>
        <span>Fruit</span>
        <Combobox.Input />
      </label>
      <Combobox.Portal>
        <Combobox.Positioner>
          <Combobox.Popup>
            <Combobox.List>
              <Combobox.Item value="apple">Apple</Combobox.Item>
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>,
  )
  const input = screen.getByRole('combobox', { name: 'Fruit' })
  await user.click(input)
  await user.keyboard('{ArrowDown}')
  await screen.findByRole('option')
  expect(input).toHaveAccessibleName('Fruit')
  expect(screen.getByRole('listbox')).toHaveAccessibleName('Fruit')
})
