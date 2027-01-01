import { expect, it, vi } from 'vitest'
import { Checkbox } from '@base-ui/react/checkbox'
import { CheckboxGroup } from '@base-ui/react/checkbox-group'
import { Radio } from '@base-ui/react/radio'
import { RadioGroup } from '@base-ui/react/radio-group'
import { Switch } from '@base-ui/react/switch'
import { act, screen } from '@mui/internal-test-utils'
import { createRenderer, isJSDOM } from '#test-utils'
import { afterReset, cancelledReset } from '../neutral/formReset'

const { render } = createRenderer()

function Newsletter(props: { role: string; checked: boolean; onChange: () => void }) {
  const { role, checked, onChange } = props
  const control = {
    name: 'news',
    value: 'yes',
    'aria-label': 'Newsletter',
    checked,
    onCheckedChange: onChange,
  }
  return (
    <form data-testid="form">
      {role === 'checkbox' && <Checkbox.Root {...control} />}
      {role === 'group' && (
        <CheckboxGroup value={checked ? ['yes'] : []} onValueChange={onChange}>
          <Checkbox.Root name="news" value="yes" aria-label="Newsletter" />
        </CheckboxGroup>
      )}
      {role === 'switch' && <Switch.Root {...control} />}
      {role === 'radio' && (
        <RadioGroup name="news" value={checked ? 'yes' : 'no'} onValueChange={onChange}>
          <Radio.Root value="no" aria-label="None" />
          <Radio.Root value="yes" aria-label="Newsletter" />
        </RadioGroup>
      )}
    </form>
  )
}

it.each([
  { role: 'checkbox', tag: 'hamur-checkbox' },
  { role: 'group', tag: 'hamur-checkbox-group' },
  { role: 'switch', tag: 'hamur-switch' },
  { role: 'radio', tag: 'hamur-radio-group' },
])('keeps the $role and submitted value in sync across native resets', async ({ role, tag }) => {
  const onChange = vi.fn()
  const { setProps } = await render(<Newsletter role={role} checked={false} onChange={onChange} />)
  const form = screen.getByTestId<HTMLFormElement>('form')
  const control = screen.getByRole(role === 'group' ? 'checkbox' : role, { name: 'Newsletter' })
  const expectState = (checked: boolean) => {
    expect(control).toHaveAttribute('aria-checked', String(checked))
    const off = role === 'radio' ? ['no'] : []
    expect(new FormData(form).getAll('news')).toEqual(checked ? ['yes'] : off)
  }
  const reset = () => act(async () => form.reset())
  expectState(false)
  await setProps({ checked: true })
  expectState(true)

  expect(await cancelledReset(reset)).toBe(1)
  expectState(true)

  await reset()
  await afterReset()
  // Web components restore their initial value. The other adapters keep the controlled
  // prop. jsdom does not invoke formResetCallback.
  const resetsProperty = !isJSDOM && Boolean(customElements.get(tag))
  expectState(!resetsProperty)
  expect(onChange).not.toHaveBeenCalled()
})
