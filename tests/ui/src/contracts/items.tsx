import { createRenderer } from '#test-utils'
import { screen, waitFor } from '@mui/internal-test-utils'
import { expect, it, vi } from 'vitest'
import { Location } from '../cascader/fixtures'
import { Members } from '../data-table/fixtures'
import { Files } from '../grid-list/fixtures'
import { Gallery, ITEMS } from '../lightbox/fixtures'
import { perform } from '../neutral/timing'
import { metadata } from '../phone-input/fixtures'
import { type as typeToken } from '../token-field/fixtures'
import { TransferFixture } from '../transfer-list/fixtures'
import { Files as TreeFiles } from '../treegrid/fixtures'
import { Picker, hours, selected } from '../wheel-picker/fixtures'

const { render } = createRenderer()
const cityRow = (city: string) => screen.getByTestId('row-' + city)

export function itemsContract(id: string, P: any) {
  it(`${id} navigates the current collection after a live replacement`, async () => {
    const run = vi.fn()
    const initial = ['Oslo', 'Rome', 'Paris']
    const reordered = ['Oslo', 'Paris', 'Rome']
    function Collection({ rows }: { rows: string[] }) {
      const first = rows[0]
      switch (id) {
        case 'grid-list':
          return <Files rows={rows} />
        case 'data-table':
          return <Members rows={rows} rootProps={{ grid: true }} />
        case 'treegrid':
          return <TreeFiles items={rows} />
        case 'wheel-picker':
          return <Picker hour={{ items: rows, defaultValue: 'Oslo' }} minute={null} />
        case 'lightbox':
          return (
            <Gallery
              rootProps={{ defaultOpen: true, items: rows.map((alt) => ({ ...ITEMS[0], alt })) }}
            />
          )
        case 'transfer-list':
          return <TransferFixture items={rows} />
        case 'cascader':
          return <Location rootProps={{ defaultOpen: true, items: rows }} />
        case 'mention-input':
        case 'token-field':
          return (
            <P.Root items={rows}>
              <P.Input aria-label="Message" data-testid="input" />
              <P.Positioner>
                <P.Popup>
                  <P.List aria-label="Cities">
                    {rows.map((value) => (
                      <P.Item key={value} value={value}>
                        {value}
                      </P.Item>
                    ))}
                  </P.List>
                </P.Popup>
              </P.Positioner>
            </P.Root>
          )
        case 'phone-input':
          return (
            <P.Root countries={rows} metadata={metadata}>
              <P.Trigger data-testid="trigger" aria-label="Country">
                Countries
              </P.Trigger>
              <P.Input aria-label="Phone" />
              <P.Positioner>
                <P.Popup>
                  <P.Search aria-label="Filter" />
                  <P.List>
                    {rows.map((value) => (
                      <P.Item key={value} value={value} data-testid={'item-' + value}>
                        {value}
                      </P.Item>
                    ))}
                  </P.List>
                </P.Popup>
              </P.Positioner>
            </P.Root>
          )
        case 'listbox':
        case 'tree':
        case 'tree-select': {
          const nodes = rows.map((city) => {
            const label = <P.ItemText>{city}</P.ItemText>
            return (
              <P.Item key={city} value={city} data-testid={`row-${city}`}>
                {P.ItemContent ? <P.ItemContent>{label}</P.ItemContent> : label}
              </P.Item>
            )
          })
          if (id === 'tree-select')
            return (
              <P.Root defaultOpen>
                <P.Trigger>City</P.Trigger>
                <P.Positioner>
                  <P.Popup>
                    <P.Tree aria-label="Cities">{nodes}</P.Tree>
                  </P.Popup>
                </P.Positioner>
              </P.Root>
            )
          return <P.Root aria-label="Cities">{nodes}</P.Root>
        }
        case 'menu':
          return (
            <P.FilterProvider defaultValue="Os">
              <P.Root defaultOpen>
                <P.Trigger>City</P.Trigger>
                <P.Positioner>
                  <P.Popup>
                    <P.Input aria-label="Filter" />
                    <P.List>
                      <P.Item>{first}</P.Item>
                      <P.Item>Rome</P.Item>
                    </P.List>
                  </P.Popup>
                </P.Positioner>
              </P.Root>
            </P.FilterProvider>
          )
        case 'select':
          return (
            <P.Root defaultValue="Oslo">
              <P.Trigger>
                <P.Value placeholder="Choose" />
              </P.Trigger>
              <P.Positioner alignItemWithTrigger={false}>
                <P.Popup>
                  <P.Item value={first}>{first}</P.Item>
                  <P.Item value="Rome">Rome</P.Item>
                </P.Popup>
              </P.Positioner>
            </P.Root>
          )
        default: {
          const list = (
            <P.List>
              <P.Item value={first} onClick={() => run(first)}>
                {first}
              </P.Item>
              <P.Item value="Rome">Rome</P.Item>
            </P.List>
          )
          if (id === 'spotlight')
            return (
              <P.Root defaultOpen>
                <P.Popup>
                  <P.Title>City</P.Title>
                  <P.Input aria-label="City" />
                  <P.Close>Close</P.Close>
                  {list}
                </P.Popup>
              </P.Root>
            )
          return (
            <P.Root openOnInputClick>
              <P.Input aria-label="City" />
              <P.Positioner>
                <P.Popup>{list}</P.Popup>
              </P.Positioner>
            </P.Root>
          )
        }
      }
    }
    const phone = id === 'phone-input'
    const { user, setProps } = await render(<Collection rows={phone ? ['US', 'GB'] : initial} />)
    const replace = () => setProps({ rows: phone ? ['FR', 'GB'] : ['Paris', 'Rome'] })
    if (id === 'menu') {
      const input = screen.getByRole('searchbox')
      await waitFor(() => expect(input).toHaveFocus())
      expect(screen.getByRole('menuitem')).toHaveTextContent('Oslo')
      await replace()
      await waitFor(() => expect(screen.queryByRole('menuitem')).toBeNull())
      expect(input).toHaveValue('Os')
    } else if (id === 'select') {
      const trigger = screen.getByRole('combobox')
      await user.click(trigger)
      await screen.findByRole('option', { name: 'Oslo', selected: true })
      await replace()
      await screen.findByRole('option', { name: 'Paris', selected: false })
      await waitFor(() => expect(trigger).toHaveTextContent('Choose'))
    } else if (['autocomplete', 'combobox', 'spotlight'].includes(id)) {
      const input = document.querySelector<HTMLInputElement>('input:not([type=hidden])')!
      await user.click(input)
      await screen.findByText('Oslo')
      if (!screen.getByText('Oslo').hasAttribute('data-highlighted'))
        await user.keyboard('{ArrowDown}')
      await waitFor(() => expect(screen.getByText('Oslo')).toHaveAttribute('data-highlighted'))
      await replace()
      const result = await screen.findByText('Paris')
      await waitFor(() => expect(result).toHaveAttribute('data-highlighted'))
      expect(input).toHaveAttribute('aria-activedescendant', result.id)
      await user.keyboard('{Enter}')
      if (id !== 'spotlight') expect(input).toHaveValue('Paris')
      else expect(run).toHaveBeenCalledWith('Paris')
    } else if (id === 'lightbox') {
      const image = await screen.findByTestId('image-0')
      expect(image).toHaveAttribute('alt', 'Oslo')
      await replace()
      await waitFor(() => expect(image).toHaveAttribute('alt', 'Paris'))
    } else if (id === 'wheel-picker') {
      await perform(() => hours().focus())
      expect(selected(hours())).toBe('Oslo')
      await setProps({ rows: reordered })
      await user.keyboard('{ArrowDown}')
      await waitFor(() => expect(selected(hours())).toBe('Paris'))
    } else if (
      ['transfer-list', 'mention-input', 'token-field', 'cascader', 'phone-input'].includes(id)
    ) {
      const source = document.querySelector('hamur-transfer-list-source hamur-transfer-list-list')
      if (source) {
        const template = document.createElement('template')
        template.innerHTML =
          '<hamur-transfer-list-item><hamur-transfer-list-item-text></hamur-transfer-list-item-text></hamur-transfer-list-item>'
        source.append(template)
        await setProps({ rows: [...initial, 'London'] })
      }
      if (phone) await user.click(screen.getByTestId('trigger'))
      if (id === 'mention-input' || id === 'token-field') {
        await user.click(screen.getByTestId('input'))
        if (id === 'token-field') await typeToken('@')
        else await user.keyboard('@')
      }
      const option = (value: string) =>
        phone ? screen.queryByTestId('item-' + value) : screen.queryByText(value)
      await waitFor(() => expect(option(phone ? 'US' : 'Oslo')).toBeVisible())
      await replace()
      await waitFor(() => expect(option(phone ? 'US' : 'Oslo')).toBeNull())
      expect(option(phone ? 'FR' : 'Paris')).toBeVisible()
    } else {
      const body = document.querySelector<any>('hamur-treegrid tbody')
      if (body)
        body.renderRow = ({ value }: { value: string }) => {
          const row = document.createElement('tr')
          row.dataset.testid = 'row-' + value
          row.innerHTML =
            '<th data-slot="treegrid-row-header"></th><td data-slot="treegrid-cell">1 KB</td>'
          row.cells[0].textContent = value
          return row
        }
      const target = (city: string) =>
        id === 'data-table' ? screen.getByTestId('cell-' + city + '-name') : cityRow(city)
      await screen.findByTestId('row-Oslo')
      await perform(() => target('Oslo').focus())
      expect(target('Oslo')).toHaveFocus()
      await setProps({ rows: reordered })
      await user.keyboard('{ArrowDown}')
      await waitFor(() => expect(target('Paris')).toHaveFocus())
      await setProps({ rows: ['Oslo', 'Rome'] })
      await waitFor(() => expect(screen.queryByTestId('row-Paris')).toBeNull())
      await waitFor(() =>
        expect([target('Rome'), target('Oslo')]).toContain(document.activeElement),
      )
    }
  })
}
