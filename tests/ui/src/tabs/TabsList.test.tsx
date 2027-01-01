import { describe, expect, it } from 'vitest'
import { createRenderer } from '#test-utils'
import { act, screen } from '@mui/internal-test-utils'
import { Tabs } from '@base-ui/react/tabs'
import { settle } from '../neutral/timing'

describe('<Tabs.List /> tab stop', () => {
  const { render } = createRenderer()

  it('restores the selected tab stop only after its ancestor is visible and no longer inert', async () => {
    const { user } = await render(
      <div>
        <button type="button">Before</button>
        <Tabs.Root value="a">
          <Tabs.List>
            <div data-testid="wrapper">
              <Tabs.Tab value="a">First</Tabs.Tab>
            </div>
            <Tabs.Tab value="b">Second</Tabs.Tab>
          </Tabs.List>
        </Tabs.Root>
      </div>,
    )
    const [first, second] = screen.getAllByRole('tab')
    const before = screen.getByRole('button', { name: 'Before' })
    const wrapper = screen.getByTestId('wrapper')
    await user.click(before)
    expect(first).toHaveAttribute('tabindex', '0')
    expect(second).toHaveAttribute('tabindex', '-1')

    await act(async () => wrapper.setAttribute('inert', ''))
    await settle()
    expect(first).toHaveAttribute('aria-selected', 'true')
    expect(first).toHaveAttribute('tabindex', '-1')
    expect(second).toHaveAttribute('tabindex', '0')
    await user.tab()
    expect(second).toHaveFocus()

    await user.click(before)
    await act(async () => {
      wrapper.removeAttribute('inert')
      wrapper.style.display = 'none'
    })
    await settle()
    expect(first).toHaveAttribute('tabindex', '-1')
    expect(second).toHaveAttribute('tabindex', '0')
    await act(async () => wrapper.style.removeProperty('display'))
    await settle()
    expect(first).toHaveAttribute('tabindex', '0')
    expect(second).toHaveAttribute('tabindex', '-1')
    expect(before).toHaveFocus()
    await user.tab()
    expect(first).toHaveFocus()
  })
})
