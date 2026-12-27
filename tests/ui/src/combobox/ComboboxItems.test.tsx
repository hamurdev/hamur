import { Combobox } from '@base-ui/react/combobox'
import { screen, waitFor } from '@mui/internal-test-utils'
import { createRenderer } from '#test-utils'
import { expect, it } from 'vitest'

const { render } = createRenderer()

function Cities({ city }: { city: string }) {
  return (
    <Combobox.Root>
      <Combobox.Input />
      <Combobox.Portal>
        <Combobox.Positioner>
          <Combobox.Popup>
            <Combobox.List>
              <Combobox.Item value={city}>{city}</Combobox.Item>
              <Combobox.Item value="Rome">Rome</Combobox.Item>
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  )
}

it('shows which refreshed result Enter will choose', async () => {
  const { user, setProps } = await render(<Cities city="Oslo" />)
  const input = screen.getByRole('combobox')
  await user.click(input)
  await user.keyboard('{ArrowDown}')
  await waitFor(() => expect(screen.getByText('Oslo')).toHaveAttribute('data-highlighted'))
  await setProps({ city: 'Paris' })
  const result = await screen.findByRole('option', { name: 'Paris' })
  await waitFor(() => expect(result).toHaveAttribute('data-highlighted'))
  expect(input).toHaveAttribute('aria-activedescendant', result.id)
  await user.keyboard('{Enter}')
  expect(input).toHaveValue('Paris')
})

function renderOption(value: string) {
  return (
    <Combobox.Item key={value} value={value}>
      {value}
    </Combobox.Item>
  )
}

for (const [locale, item, query] of [
  ['de-DE', 'Hauptstraße', 'STRASSE'],
  ['de-DE', 'StraSSe', 'straße'],
  ['de-DE', 'Café', 'Cafe\u0301'],
  ['tr-TR', 'İzmir', 'izmir'],
  ['tr-TR', 'Isparta', 'ısparta'],
  ['ko-KR', '한글', '한'],
  ['en-US', 'New-York', 'new-york'],
  ['en-US', '👩🏽‍💻', '👩🏽‍💻'],
]) {
  it(`finds ${item} with ${query} in ${locale}`, async () => {
    const { user } = await render(
      <Combobox.Root items={[item, 'Oslo']} locale={locale} inline>
        <Combobox.Input aria-label="Search" />
        <Combobox.List>
          {customElements.get('hamur-combobox') ? [item, 'Oslo'].map(renderOption) : renderOption}
        </Combobox.List>
      </Combobox.Root>,
    )
    await user.click(screen.getByRole('combobox'))
    await user.paste(query)
    await waitFor(() => {
      expect(screen.queryAllByRole('option').map((option) => option.textContent)).toEqual([item])
    })
    if (item === 'New-York') {
      await user.clear(screen.getByRole('combobox'))
      await user.paste('newyork')
      await waitFor(() => expect(screen.queryAllByRole('option')).toHaveLength(0))
    }
  })
}
