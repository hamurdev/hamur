import { describe, expect, it, vi } from 'vitest'
import { Combobox } from '@base-ui/react/combobox'
import { Dialog } from '@base-ui/react/dialog'
import { screen, waitFor } from '@mui/internal-test-utils'
import { createRenderer } from '#test-utils'
import { topLayerConformanceTests } from '../top-layer/topLayerConformanceTests'

const { render } = createRenderer()

topLayerConformanceTests({
  render,
  parts: Combobox,
  name: 'Combobox',
  positioned: true,
  trigger: (testId, parts) => (
    <span>
      <parts.Input aria-label="Fruit" />
      <parts.Trigger data-testid={testId}>Open</parts.Trigger>
    </span>
  ),
  close: (testId, parts) => (
    <parts.List>
      <parts.Item value="close" data-testid={testId}>
        Close
      </parts.Item>
    </parts.List>
  ),
  closeReason: 'item-press',
  nested: false,
  focus: false,
})

describe('<Combobox /> with an inline list', () => {
  it('renders the list in place, out of the top layer, and filters it', async () => {
    const { user } = await render(
      <div data-testid="container">
        <Combobox.Root items={['apple', 'banana', 'cherry']} inline>
          <Combobox.Input data-testid="input" aria-label="Fruit" />
          <Combobox.List data-testid="list">
            {(item: string) => (
              <Combobox.Item key={item} value={item}>
                {item}
              </Combobox.Item>
            )}
          </Combobox.List>
        </Combobox.Root>
      </div>,
    )
    expect(screen.getByTestId('list').parentElement).toBe(screen.getByTestId('container'))
    expect(screen.getByTestId('container').querySelector('[popover]')).toBe(null)

    await user.click(screen.getByTestId('input'))
    await user.keyboard('ban')

    await waitFor(() => {
      expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['banana'])
    })
    expect(screen.getByTestId('container').querySelector('[popover]')).toBe(null)
    expect(document.querySelector('[popover]')).toBe(null)
  })
})

it.each([
  { empty: false, closes: true },
  { empty: true, closes: false },
])('Escape closes the surrounding Dialog: $closes (Empty: $empty)', async ({ empty, closes }) => {
  const onOpenChange = vi.fn()
  const items = ['apple']
  const option = (item: string) => (
    <Combobox.Item key={item} value={item}>
      {item}
    </Combobox.Item>
  )
  const { user } = await render(
    <Dialog.Root defaultOpen onOpenChange={onOpenChange}>
      <Dialog.Popup initialFocus={false}>
        <Dialog.Title>Choose fruit</Dialog.Title>
        <Combobox.Root items={items}>
          <Combobox.Input aria-label="Fruit" />
          <Combobox.Positioner>
            <Combobox.Popup>
              {empty && <Combobox.Empty>No results</Combobox.Empty>}
              <Combobox.List>
                {customElements.get('hamur-combobox') ? items.map(option) : option}
              </Combobox.List>
            </Combobox.Popup>
          </Combobox.Positioner>
        </Combobox.Root>
      </Dialog.Popup>
    </Dialog.Root>,
  )
  const input = screen.getByRole('combobox')
  await user.click(input)
  await user.keyboard('ap')
  await screen.findByRole('option', { name: 'apple' })
  await user.keyboard('z')
  await waitFor(() => expect(screen.queryAllByRole('option')).toHaveLength(0))
  expect(input).toHaveAttribute('aria-expanded', 'true')
  expect(onOpenChange).not.toHaveBeenCalled()

  await user.keyboard('{Escape}')
  expect(onOpenChange).toHaveBeenCalledTimes(closes ? 1 : 0)
  if (closes) expect(onOpenChange.mock.calls[0][1].reason).toBe('escape-key')
  else expect(input).toHaveAttribute('aria-expanded', 'false')
})
