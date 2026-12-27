import { Checkbox } from '@base-ui/react/checkbox'
import { Radio } from '@base-ui/react/radio'
import { createRenderer } from '#test-utils'
import { act, fireEvent } from '@mui/internal-test-utils'
import { expect, it } from 'vitest'
import { realm } from '../../../../packages/ui-core/src/primitive/env'
import { Basic as Angle } from '../angle-slider/fixtures'
import { Schedule, range } from '../availability-grid/fixtures'
import { Cropper, INITIAL, setupLayout, measure } from '../image-cropper/fixtures'
import { afterReset, cancelledReset } from '../neutral/formReset'
import { perform } from '../neutral/timing'
import { Basic as Repeater, LINES } from '../repeater/fixtures'
import { Bar } from '../save-bar/fixtures'
import { Basic as Segments } from '../segment-group/fixtures'
import { Page as Pad, LINE } from '../signature-pad/fixtures'
import { Basic as Sortable } from '../sortable-list/fixtures'
import { type as typeToken } from '../token-field/fixtures'
import { Recorder, recording } from '../voice-recorder/fixtures'
import { Picker as Week } from '../week-picker/fixtures'
import { Picker, hours, option, selected } from '../wheel-picker/fixtures'
import { editor, inputSelector } from './editor'

const { render } = createRenderer()

export function field(id: string, P: any, options?: Record<string, any>) {
  const props = options ?? { name: 'choice' }
  switch (id) {
    case 'wheel-picker':
      return <Picker hour={{ form: 'owner', ...options }} minute={null} />
    case 'search-field':
      return (
        <P.Root defaultValue="apple" {...options}>
          <P.Input form="owner" name="choice" />
        </P.Root>
      )
    case 'angle-slider':
      return <Angle rootProps={props} />
    case 'availability-grid':
      return <Schedule rootProps={props} />
    case 'image-cropper':
      return <Cropper rootProps={{ defaultValue: INITIAL, ...props }} />
    case 'week-picker':
      return <Week rootProps={props} />
    case 'signature-pad':
      return <Pad rootProps={{ defaultValue: [LINE], format: 'json', ...props }} />
    case 'voice-recorder':
      return <Recorder rootProps={props} />
    case 'sortable-list':
      return <Sortable rootProps={props} />
    case 'repeater':
      return <Repeater rootProps={props} />
    case 'segment-group':
      return <Segments rootProps={props} />
    case 'checkbox-group':
      return (
        <P {...props}>
          <Checkbox.Root value="pear" />
        </P>
      )
    case 'radio-group':
      return (
        <P {...props}>
          <Radio.Root value="pear" />
        </P>
      )
    case 'color-swatch-picker':
      return (
        <P.Root aria-label="Colors" {...props}>
          <P.Item value="#00ff00" />
        </P.Root>
      )
    case 'rating':
      return (
        <P.Root aria-label="Rating" {...props} max={1}>
          <P.Item value={1}>One</P.Item>
        </P.Root>
      )
    case 'slider':
      return (
        <P.Root {...props}>
          <P.Control>
            <P.Thumb aria-label="Cost" />
          </P.Control>
        </P.Root>
      )
    case 'tree':
      return (
        <P.Root aria-label="Food" {...props}>
          <P.Item value="pear">
            <P.ItemContent>
              <P.ItemText>Pear</P.ItemText>
            </P.ItemContent>
          </P.Item>
        </P.Root>
      )
    case 'listbox':
      return (
        <P.Root aria-label="Food" {...props}>
          <P.Item value="pear">Pear</P.Item>
        </P.Root>
      )
    case 'select':
      return (
        <P.Root {...props}>
          <P.Trigger>Food</P.Trigger>
        </P.Root>
      )
    case 'switch':
    case 'checkbox':
    case 'file-upload':
      return <P.Root aria-label="Food" {...props} />
    default:
      if (id.endsWith('calendar')) return <P.Root aria-label="Date" {...props} />
      return editor(
        id,
        P,
        ['cascader', 'combobox', 'autocomplete', 'tree-select'].includes(id)
          ? { ...props, defaultOpen: false }
          : props,
      )
  }
}

export function editValue(id: string, initial: any): unknown {
  if (id.includes('range')) {
    const value = editValue(id === 'range-calendar' ? 'calendar' : id.replace('-range', ''), null)
    return { start: value, end: value }
  }
  if (id.startsWith('year-')) return '2026'
  if (id.startsWith('month-')) return '2026-11'
  if (id === 'date-time-field') return '2026-11-07T10:30'
  if (id.startsWith('date-') || id.endsWith('calendar') || id === 'week-picker') return '2026-11-09'
  if (id.startsWith('time-')) return '10:30'
  switch (id) {
    case 'availability-grid':
      return [range(1, '09:00', '10:00')]
    case 'checkbox':
    case 'switch':
      return true
    case 'color-picker':
    case 'color-swatch-picker':
      return '#00ff00'
    case 'rating':
      return 1
    case 'slider':
    case 'angle-slider':
    case 'number-field':
      return 42
    case 'currency-input':
      return '42'
    case 'duration-field':
      return 'PT1H30M'
    case 'file-upload':
      return [new File(['test'], 'file.txt')]
    case 'voice-recorder':
      return recording()
    case 'segment-group':
      return 'month'
    case 'phone-input':
      return '+14155551234'
    case 'otp-field':
    case 'masked-input':
      return '12'
    case 'payment-card':
      return '4242424242424242'
    case 'repeater':
      return LINES.slice(1)
    case 'sortable-list':
      return initial.toReversed()
    case 'transfer-list':
      return ['Leather seats']
    case 'tree-select':
      return 'apple'
    case 'cascader':
      return 'tokyo'
    default:
      return Array.isArray(initial) ? ['pear'] : 'pear'
  }
}

export function resetContract(id: string, P: any) {
  if (id === 'image-cropper') setupLayout()
  it(`${id} restores its initial value only for an accepted reset of its owner`, async () => {
    const external = id === 'wheel-picker' || id === 'search-field'
    const native = [
      'password-input',
      'inline-completion',
      'mention-input',
      'input',
      'textarea-autosize',
      'toolbar',
      'prompt-input',
    ].includes(id)
    const managed = [
      'otp-field',
      'calendar',
      'range-calendar',
      'month-range-picker',
      'year-range-picker',
      'month-picker',
      'year-picker',
      'checkbox',
      'checkbox-group',
      'switch',
      'radio-group',
      'select',
      'combobox',
      'autocomplete',
      'listbox',
      'slider',
      'number-field',
      'angle-slider',
      'tree-select',
      'date-field',
      'date-time-field',
      'time-field',
      'date-picker',
      'date-range-picker',
      'time-picker',
      'time-range-picker',
    ].includes(id)
    const control = field(id, P)
    const { user } = await render(
      id === 'prompt-input' ? (
        <div>
          <form id="other" />
          {control}
        </div>
      ) : (
        <div>
          <form id="other">{external ? control : null}</form>
          <form id="owner">{external ? null : control}</form>
          {managed ? <Bar forms={['owner']} /> : null}
        </div>
      ),
    )
    let owner = document.querySelector<HTMLFormElement>(
      id === 'prompt-input' ? 'form:not(#other)' : '#owner',
    )!
    const other = document.querySelector<HTMLFormElement>('#other')!
    const instanceName = id === 'payment-card' ? 'payment-card-number' : id
    const instance = [...realm.kept].find((i) => i.primitive.name === instanceName)
    const key = ['switch', 'checkbox'].includes(id)
      ? 'checked'
      : id === 'search-highlight'
        ? 'query'
        : 'value'
    const input = document.querySelector<HTMLInputElement>(inputSelector)!
    const submitted = () => Array.from(new FormData(owner))
    const read = () =>
      ['image-cropper', 'signature-pad', 'token-field'].includes(id)
        ? submitted()
        : id === 'wheel-picker'
          ? selected(hours())
          : native || id === 'search-field'
            ? input.value
            : ((instance!.state as any)[key] ?? null)
    if (id === 'image-cropper') await measure()
    await act(afterReset)
    const start = read()
    const before = submitted()
    if (id === 'wheel-picker') await user.click(option(hours(), '12'))
    else if (id === 'image-cropper')
      await perform(() => (instance!.api as any).controller.actions.setValue({ ...INITIAL, x: 10 }))
    else if (id === 'signature-pad')
      await user.click(document.querySelector('[data-testid=clear]')!)
    else if (id === 'token-field') {
      await user.click(input)
      await typeToken('a')
    } else if (native || id === 'search-field')
      await fireEvent.input(input, { target: { value: 'pear' } })
    else
      await perform(() =>
        (instance!.api as any)['~change'](key, editValue(id, start), {
          event: new Event('change'),
          reason: 'none',
          automatic: true,
        }),
      )
    await act(afterReset)
    const edited = read()
    expect(edited, 'edit').not.toEqual(start)
    const changed = submitted()
    await act(async () => {
      other.reset()
      await afterReset()
    })
    expect(read(), 'unrelated').toEqual(edited)
    await act(async () => {
      expect(await cancelledReset(() => owner.reset())).toBe(1)
    })
    expect(read(), 'cancelled').toEqual(edited)
    expect(submitted()).toEqual(changed)
    if (external) {
      const replacement = document.createElement('form')
      replacement.id = owner.id
      owner.replaceWith(replacement)
      owner = replacement
    }
    await act(async () => {
      owner.reset()
      await afterReset()
    })
    expect(read(), 'accepted').toEqual(start)
    expect(submitted(), 'submission').toEqual(before)
  })
}
