import { expect, it } from 'vitest'
import { Checkbox } from '@base-ui/react/checkbox'
import { screen } from '@mui/internal-test-utils'
import { createRenderer } from '#test-utils'

const { render } = createRenderer()

it('keeps the check mark out of the checkbox name', async () => {
  const { user } = await render(
    <label>
      <Checkbox.Root>
        <Checkbox.Indicator>✓</Checkbox.Indicator>
      </Checkbox.Root>
      Accept terms
    </label>,
  )
  const box = screen.getByRole('checkbox', { name: 'Accept terms' })
  await user.click(box)
  expect(box).toHaveAccessibleName('Accept terms')
})
