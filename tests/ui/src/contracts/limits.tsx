import { Menu } from '@base-ui/react/menu'
import { RadioGroup } from '@base-ui/react/radio-group'
import { Toggle } from '@base-ui/react/toggle'
import { Basic as Copy } from '../clipboard/fixtures'
import { Posts, createSource } from '../infinite-scroll/fixtures'
import { Prompt } from '../prompt-input/fixtures'
import { createRenderer } from '#test-utils'
import { fireEvent, waitFor } from '@mui/internal-test-utils'
import { describe, expect, it, vi } from 'vitest'
import { changeKey } from '../../../../packages/ui-core/src/primitive/options'
import { setupLayout, measure } from '../image-cropper/fixtures'
import { useFakeMedia } from '../media-player/fixtures'
import { UnitCalendar } from '../neutral/calendarUnitSuite'
import { perform, settle } from '../neutral/timing'
import { measured, useLayout } from '../truncated-text/fixtures'
import { Basic as Sortable } from '../sortable-list/fixtures'
import { Week } from '../week-calendar/fixtures'
import { control, sample } from './change'
import { editor, inputSelector } from './editor'

const { render } = createRenderer()

function calendar(id: string, P: any, props: Record<string, unknown>) {
  if (id === 'week-calendar') return <Week {...props} />
  if (id.startsWith('year') || id.startsWith('month'))
    return <UnitCalendar ns={P} unit={id.startsWith('year') ? 'year' : 'month'} rootProps={props} />
  return (
    <P.Root aria-label="Date" locale="en-US" today="2026-11-07" {...props}>
      <P.Grid>
        {(grid: any) => (
          <P.GridBody>
            {grid.weeks.map((week: any[], index: number) => (
              <P.GridRow key={index}>
                {week.map((entry) => (
                  <P.Cell key={entry.date} date={entry.date}>
                    <P.Day />
                  </P.Cell>
                ))}
              </P.GridRow>
            ))}
          </P.GridBody>
        )}
      </P.Grid>
    </P.Root>
  )
}

const find = (selector: string) => document.querySelector<HTMLElement>(selector)

const locked = () =>
  Array.from(document.querySelectorAll(':disabled,[aria-disabled=true],[data-disabled],[inert]'))
    .length

const values = () =>
  Array.from(document.querySelectorAll<HTMLInputElement>('input,textarea'), (el) => [
    el.value,
    el.checked,
  ])

const selectors: Record<string, string> = {
  clipboard: '[data-testid=trigger]',
  'infinite-scroll': '[data-testid=trigger-end]',
  'prompt-input': '[data-testid=input]',
  spotlight: '[aria-label=Filter]',
  'angle-slider': '[role=slider]',
  'availability-grid': '[role=gridcell][tabindex="0"]',
  'camera-capture': '[data-testid=trigger]',
  'data-table': '[data-testid=cell-alan-name]',
  'grid-list': '[data-testid=row-report]',
  'image-compare': '[role=slider]',
  'image-cropper': '[data-testid=area]',
  'media-player': '[data-testid=mute]',
  repeater: '[data-testid=handle-a]',
  scheduler: '[role=gridcell][tabindex="0"]',
  'signature-pad': '[data-testid=control]',
  slider: '[role=slider]',
  'sortable-list': '[data-testid=handle-apples]',
  splitter: '[data-testid=separator-0]',
  'transfer-list': '[data-testid=action-moveAllToTarget]',
  'wheel-picker': '[data-testid=hour]',
}

export function limitsContract(id: string, P: any) {
  describe(id, () => {
    if (id === 'image-cropper') setupLayout()
    if (id === 'media-player') useFakeMedia()
    if (id === 'truncated-text') useLayout()
    if (id.endsWith('calendar')) {
      it('moves the active cell inside a new minimum', async () => {
        const min = id.startsWith('year')
          ? '2027'
          : id.startsWith('month')
            ? '2026-12'
            : '2026-11-22'
        const change = vi.fn()
        function Page({ bounded }: { bounded: boolean }) {
          return calendar(id, P, { min: bounded ? min : undefined, onValueChange: change })
        }
        const { setProps } = await render(<Page bounded={false} />)
        const stops = () =>
          document.querySelectorAll<HTMLElement>(
            id === 'week-calendar' ? 'tbody tr[tabindex="0"]' : '[role=gridcell][tabindex="0"]',
          )
        const old = stops()[0]
        await perform(() => old.focus())
        expect(old).toHaveFocus()
        await setProps({ bounded: true })
        await waitFor(() => expect(stops()).toHaveLength(1))
        const next = stops()[0]
        expect(next.dataset.value! >= min).toBe(true)
        await waitFor(() => expect(stops()[0]).toHaveFocus())
        expect(change).not.toHaveBeenCalled()
      })
      return
    }
    it('blocks edits after disabling the active control', async () => {
      const change = vi.fn()
      const source = id === 'infinite-scroll' ? createSource({ mode: 'promise' }) : null
      const fieldKey = ['toolbar', 'menubar', 'infinite-scroll', 'clipboard', 'radio'].includes(id)
        ? 'value'
        : sample(id, P)[0]
      function Page({ disabled }: { disabled: boolean }) {
        const props = { disabled, [changeKey(fieldKey)]: change }
        if (id === 'menubar')
          return (
            <P disabled={disabled}>
              <Menu.Root onOpenChange={change}>
                <Menu.Trigger>File</Menu.Trigger>
              </Menu.Root>
            </P>
          )
        if (id === 'radio')
          return (
            <RadioGroup onValueChange={change}>
              <P.Root value="a" disabled={disabled} />
            </RadioGroup>
          )
        if (id === 'field')
          return (
            <P.Root disabled={disabled}>
              <P.Control aria-label="Code" onValueChange={change} />
            </P.Root>
          )
        if (id === 'toggle-group')
          return (
            <P {...props}>
              <Toggle value="a">A</Toggle>
            </P>
          )
        if (id === 'clipboard') return <Copy rootProps={{ disabled, onStatusChange: change }} />
        if (id === 'infinite-scroll')
          return <Posts source={source!} rootProps={{ mode: 'manual', disabled }} />
        if (id === 'prompt-input') return <Prompt rootProps={{ disabled, onSubmit: change }} />
        if (id === 'payment-card')
          return (
            <P.Root disabled={disabled}>
              <P.Number aria-label="Card" onValueChange={change} />
            </P.Root>
          )
        if (id === 'spotlight')
          return (
            <P.Root defaultOpen onValueChange={change}>
              <P.Popup>
                <P.Title>Find</P.Title>
                <P.Input aria-label="Filter" disabled={disabled} />
                <P.List>
                  <P.Item value="a">A</P.Item>
                </P.List>
              </P.Popup>
            </P.Root>
          )
        if (id === 'sortable-list') return <Sortable staticOrder="forward" rootProps={props} />
        if (id === 'file-upload')
          return (
            <P.Root {...props}>
              <P.Trigger>Upload</P.Trigger>
            </P.Root>
          )
        if (id === 'tree-select')
          return (
            <P.Root {...props}>
              <P.Trigger>Open</P.Trigger>
            </P.Root>
          )
        if (id === 'context-menu')
          return (
            <P.Root disabled={disabled} onOpenChange={change}>
              <P.Trigger tabIndex={0}>Open</P.Trigger>
            </P.Root>
          )
        if (id === 'data-table') return control(id, P, { ...props, grid: true })
        if (id === 'toolbar') return editor(id, P, { disabled })
        if (id === 'password-input' || id === 'inline-completion')
          return editor(id, P, { disabled })
        if (id === 'truncated-text' || id === 'tooltip')
          return control(id, P, { disabled, defaultOpen: true })
        if (id === 'menu') return control(id, P, { disabled })
        if (id === 'slider' || id === 'number-field')
          return control(id, P, { ...props, defaultValue: 5, max: disabled ? 6 : 10 })
        if (id === 'rating') return control(id, P, { ...props, defaultValue: 1 })
        return control(id, P, props)
      }
      const { setProps } = await render(<Page disabled={false} />)
      if (id === 'image-cropper') await measure()
      if (id === 'truncated-text') await measured()
      const target =
        find(selectors[id] ?? '[role=spinbutton]') ??
        find(inputSelector) ??
        find('[tabindex="0"]:not([data-base-ui-focus-guard])') ??
        find('button:not([data-testid=before], [data-testid=after],:disabled)')
      expect(target, 'focus target').toBeTruthy()
      await perform(() => target!.focus())
      expect(
        document.activeElement === target || target!.contains(document.activeElement),
        'active',
      ).toBe(true)
      const enabled = locked()
      if (id === 'slider') {
        const track = find('[data-slot=slider-control]')!
        vi.spyOn(track, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 20))
        await fireEvent.pointerDown(track, {
          pointerType: 'mouse',
          isPrimary: true,
          button: 0,
          buttons: 1,
          clientX: 50,
          clientY: 10,
        })
        expect(find('[data-dragging]')).toBeTruthy()
      }
      const tooltip = id === 'tooltip' || id === 'truncated-text'
      if (tooltip) await waitFor(() => expect(find('[data-testid=popup]')).toBeTruthy())
      await setProps({ disabled: true })
      await settle()
      change.mockClear()
      if (id === 'slider') expect(find('[data-dragging]')).toBeNull()
      const before = values()
      for (const key of ['ArrowUp', 'Enter', ' ']) {
        await perform(() =>
          target!.dispatchEvent(
            new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
          ),
        )
      }
      if (id === 'context-menu') await fireEvent.contextMenu(target!)
      if (target!.matches('button,[role=button],[role=checkbox],[role=switch]'))
        await fireEvent.click(target!)
      await settle()
      expect(change).not.toHaveBeenCalled()
      if (source) expect(source.calls).toHaveLength(0)
      expect(values()).toEqual(before)
      if (tooltip)
        await waitFor(() => expect(find('[data-testid=popup]:not([data-closed])')).toBeNull())
      else if (id !== 'context-menu') expect(locked(), 'disabled').toBeGreaterThan(enabled)
      await setProps({ disabled: false })
      await settle()
      if (id === 'context-menu') {
        await fireEvent.contextMenu(target!)
        expect(change).toHaveBeenCalled()
      } else if (!tooltip) expect(locked(), 'enabled').toBe(enabled)
    })
  })
}
