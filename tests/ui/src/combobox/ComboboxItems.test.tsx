import { Combobox } from '@base-ui/react/combobox'
import { screen, waitFor } from '@mui/internal-test-utils'
import { createRenderer } from '#test-utils'
import { expect, it, vi } from 'vitest'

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

it('keeps focus in the input when ArrowLeft collapses a text selection before a chip', async () => {
  const { user } = await render(
    <Combobox.Root multiple defaultValue={['apple']}>
      <Combobox.Chips>
        <Combobox.Chip data-testid="chip">apple</Combobox.Chip>
        <Combobox.Input data-testid="input" />
      </Combobox.Chips>
    </Combobox.Root>,
  )
  const input = screen.getByTestId('input') as HTMLInputElement
  await user.type(input, 'pear')
  input.select()
  expect(input.selectionEnd).toBe(4)
  await user.keyboard('{ArrowLeft}')
  expect(input).toHaveFocus()
  input.setSelectionRange(0, 0)
  await user.keyboard('{ArrowLeft}')
  expect(screen.getByTestId('chip')).toHaveFocus()
})

it.each(['Delete', 'Backspace'])(
  'keeps focus on the chip when removal with %s is canceled',
  async (key) => {
    const onValueChange = vi.fn((_: unknown, details: { cancel(): void }) => details.cancel())
    const { user } = await render(
      <Combobox.Root multiple defaultValue={['apple', 'banana']} onValueChange={onValueChange}>
        <Combobox.Chips>
          <Combobox.Chip data-testid="apple">apple</Combobox.Chip>
          <Combobox.Chip>banana</Combobox.Chip>
          <Combobox.Input />
        </Combobox.Chips>
      </Combobox.Root>,
    )
    await user.click(screen.getByRole('combobox'))
    await user.keyboard('{ArrowLeft}{ArrowLeft}')
    const apple = screen.getByTestId('apple')
    expect(apple).toHaveFocus()

    await user.keyboard(`{${key}}`)
    expect(onValueChange.mock.calls.map(([value]) => value)).toEqual([['banana']])
    expect(apple).toHaveFocus()
  },
)

it.each(['flat', 'grouped'])('matches object references in %s items', async (shape) => {
  const city = shape === 'flat' ? { id: 1 } : { value: 'OSL' }
  const other = { value: { ...city }, label: 'Paris' }
  const code = { value: 'OSL', label: 'Airport' }
  const selected = { value: city, label: 'Oslo' }
  const items =
    shape === 'flat'
      ? [other, selected]
      : [
          { value: 'codes', items: [code] },
          { value: 'cities', items: [other, selected] },
        ]
  await render(
    <Combobox.Root items={items} defaultValue={city}>
      <Combobox.Trigger data-testid="city">
        <Combobox.Value />
      </Combobox.Trigger>
    </Combobox.Root>,
  )
  expect(screen.getByTestId('city').textContent).toBe('Oslo')
})

it('uses itemToStringLabel before the selected object and item labels', async () => {
  const city = { id: 1, label: 'Oslo' }
  await render(
    <Combobox.Root
      items={[{ value: city, label: 'Norway' }]}
      defaultValue={city}
      itemToStringLabel={(item) => `City ${item.id}`}
    >
      <Combobox.Trigger data-testid="city">
        <Combobox.Value />
      </Combobox.Trigger>
    </Combobox.Root>,
  )
  expect(screen.getByTestId('city').textContent).toBe('City 1')
})
