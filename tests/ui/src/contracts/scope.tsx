import { Field } from '@base-ui/react/field'
import { createRenderer } from '#test-utils'
import { fireEvent, waitFor } from '@mui/internal-test-utils'
import { expect, it, onTestFinished, vi } from 'vitest'
import { Schedule } from '../availability-grid/fixtures'
import { Page as Profile } from '../editable/fixtures'
import { ITEMS } from '../lightbox/fixtures'
import { announce } from '../live-announcer/fixtures'
import { shadowContainer } from '../neutral/shadow'
import { perform } from '../neutral/timing'
import { Page as Pad } from '../signature-pad/fixtures'
import { Checkout, requiredField } from '../stepper/fixtures'
import { Recorder } from '../voice-recorder/fixtures'

const { render } = createRenderer()

function modal(id: string, P: any) {
  if (id === 'focus-trap')
    return (
      <P modal>
        <button>Close</button>
      </P>
    )
  const props: Record<string, unknown> = { defaultOpen: true }
  if (!['alert-dialog', 'spotlight', 'lightbox'].includes(id)) props.modal = true
  if (id === 'tour') props.steps = [{ id: 'one' }]
  if (id === 'lightbox') props.items = ITEMS
  if (id === 'cascader') props.items = ['one']
  const content = (
    <P.Popup aria-label="Settings">
      {P.Title && <P.Title>Settings</P.Title>}
      <button data-testid="done">Done</button>
      {id === 'popconfirm' && <P.Cancel>Cancel</P.Cancel>}
    </P.Popup>
  )
  const combo = id === 'combobox' || id === 'autocomplete'
  return (
    <P.Root {...props}>
      {combo && <P.Input aria-label="Search" />}
      <P.Trigger data-testid="trigger">Open</P.Trigger>
      {P.Positioner ? (
        <P.Positioner>{content}</P.Positioner>
      ) : id === 'drawer' ? (
        <P.Viewport>{content}</P.Viewport>
      ) : (
        content
      )}
    </P.Root>
  )
}

export function scopeContract(id: string, P: any) {
  it(`${id} resolves its targets in the mounted tree and releases them on removal`, async () => {
    const { shadow, container } = shadowContainer()
    const sibling = shadow.appendChild(document.createElement('button'))
    sibling.setAttribute('aria-hidden', 'false')
    if (id === 'form' || id === 'stepper') {
      const frame = document.body.appendChild(document.createElement('iframe'))
      onTestFinished(() => frame.remove())
      const doc = frame.contentDocument!
      const invalid = requiredField(
        'street',
        { validate: () => 'Try again' },
        { defaultValue: 'bad' },
      )
      const page =
        id === 'form' ? (
          <P>
            {invalid}
            <button type="submit" data-testid="next">
              Save
            </button>
          </P>
        ) : (
          <Checkout options={{ content: { address: invalid } }} />
        )
      const target = id === 'form' ? doc.body.appendChild(doc.createElement('div')) : container
      await render(page, { container: target })
      const input = target.querySelector<HTMLInputElement>('input')!
      input.setSelectionRange(1, 1)
      await fireEvent.click(target.querySelector('[data-testid="next"]')!)
      await waitFor(() => expect((id === 'form' ? doc : shadow).activeElement).toBe(input))
      expect([input.selectionStart, input.selectionEnd]).toEqual([0, 3])
      return
    }
    if (id === 'live-announcer') {
      await render(<P />, { container })
      sibling.focus()
      announce('Saved')
      await waitFor(() => expect(container.textContent).toContain('Saved'))
      return
    }
    if (id === 'otp-field') {
      const decoy = document.body.appendChild(document.createElement('form'))
      decoy.id = 'verify'
      onTestFinished(() => decoy.remove())
      const wrong = vi.fn((event: Event) => event.preventDefault())
      const local = vi.fn((event: Event) => event.preventDefault())
      decoy.addEventListener('submit', wrong)
      await render(
        <div>
          <form id="verify" />
          <P.Root form="verify" autoSubmit length={1}>
            <P.Input />
          </P.Root>
        </div>,
        { container },
      )
      container.querySelector('form')!.addEventListener('submit', local)
      await fireEvent.input(container.querySelector('input:not([aria-hidden])')!, {
        target: { value: '4' },
      })
      expect(local).toHaveBeenCalledOnce()
      expect(wrong).not.toHaveBeenCalled()
      return
    }
    const labelParts: Record<string, [any, string]> = {
      'availability-grid': [
        <Field.Root>
          <Field.Label data-testid="label">Schedule</Field.Label>
          <Schedule />
        </Field.Root>,
        '[role=gridcell][tabindex="0"]',
      ],
      editable: [<Profile />, '[data-testid=preview]'],
      'signature-pad': [<Pad />, '[data-testid=control]'],
      'voice-recorder': [<Recorder options={{ field: true }} />, '[data-testid=trigger]'],
      field: [
        <Field.Root>
          <Field.Label data-testid="label">Name</Field.Label>
          <Field.Control />
        </Field.Root>,
        'input',
      ],
    }
    if (labelParts[id]) {
      const [page, selector] = labelParts[id]
      const { user } = await render(page, { container })
      const control = container.querySelector<HTMLElement>(selector)!
      expect(control).toBeTruthy()
      sibling.focus()
      await user.click(container.querySelector<HTMLElement>('[data-testid=label]')!)
      expect(shadow.activeElement).toBe(control)
      return
    }
    const mounted = await render(modal(id, P), { container })
    if (P.Positioner && !['tour', 'combobox', 'autocomplete'].includes(id)) {
      const trigger = container.querySelector('[data-testid=trigger]')!
      await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'true'))
      const done = container.querySelector<HTMLElement>('[data-testid=done]')!
      await perform(() => done.focus())
      await mounted.user.keyboard('{Escape}')
      await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'false'))
      expect(shadow.activeElement).not.toBe(done)
      return
    }
    const hidden = () => sibling.matches('[aria-hidden=true],[inert]')
    await waitFor(() => expect(hidden()).toBe(true))
    expect(shadow.host).not.toHaveAttribute('aria-hidden', 'true')
    await perform(() => mounted.unmount())
    await waitFor(() => expect(hidden()).toBe(false))
    expect(sibling).toHaveAttribute('aria-hidden', 'false')
  })
}
