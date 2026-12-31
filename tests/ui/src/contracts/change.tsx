import { createRenderer } from '#test-utils'
import { fireEvent, screen, waitFor } from '@mui/internal-test-utils'
import { describe, expect, it, vi } from 'vitest'
import { createChangeEventDetails } from '../../../../packages/ui-core/src/events'
import { realm } from '../../../../packages/ui-core/src/primitive/env'
import { changeKey, defaultKey } from '../../../../packages/ui-core/src/primitive/options'
import { Contacts } from '../alphabet-index/fixtures'
import { Banner } from '../announcement-banner/fixtures'
import { Group } from '../composite/fixtures'
import { Scene } from '../list-detail/fixtures'
import { measured, useLayout } from '../truncated-text/fixtures'
import { Heatmap } from '../calendar-heatmap/fixtures'
import { Camera } from '../camera-capture/fixtures'
import { TestCarousel } from '../carousel/fixtures'
import { Members } from '../data-table/fixtures'
import { Menu } from '../drill-down-menu/fixtures'
import { Files } from '../grid-list/fixtures'
import { Compare } from '../image-compare/fixtures'
import { getImageCropperPartModel } from '../../../../packages/ui-dom/src/image-cropper'
import reasonsByPart from '../../../../scripts/ui/reports/contract-reasons.json'
import { INITIAL, setupLayout, measure } from '../image-cropper/fixtures'
import { Viewer } from '../json-tree-view/fixtures'
import { Output } from '../log/fixtures'
import { Basic as Player, useFakeMedia, media } from '../media-player/fixtures'
import { Thread } from '../message-thread/fixtures'
import { nextFrame, perform, settle, realWait } from '../neutral/timing'
import { LINES } from '../repeater/fixtures'
import { Week } from '../scheduler/fixtures'
import { Shell } from '../sidebar/fixtures'
import { LINE } from '../signature-pad/fixtures'
import { FRUITS } from '../sortable-list/fixtures'
import { TestSplitter } from '../splitter/fixtures'
import { Checkout } from '../stepper/fixtures'
import { Viewer as Stories } from '../stories/fixtures'
import { Page } from '../swipe-actions/fixtures'
import { Doc } from '../table-of-contents/fixtures'
import { Filters } from '../tag-group/fixtures'
import { Basic as Timer } from '../timer/fixtures'
import { focus as focusToken, wait, shown, text, type as typeToken } from '../token-field/fixtures'
import { Files as Rows } from '../treegrid/fixtures'
import { View } from '../zoomable-view/fixtures'
import { editor, inputSelector } from './editor'
import { popup } from './exit'
import { editorRequest, additionalChanges } from './veto'
import { editValue, field } from './reset'

const { render } = createRenderer()
const item = () => screen.getByTestId('item-A')
const fixtures: Record<string, any> = {
  composite: Group,
  'announcement-banner': Banner,
  'list-detail': Scene,
  'alphabet-index': Contacts,
  'calendar-heatmap': Heatmap,
  'camera-capture': Camera,
  carousel: TestCarousel,
  'data-table': Members,
  'drill-down-menu': Menu,
  'grid-list': Files,
  'image-compare': Compare,
  'json-tree-view': Viewer,
  log: Output,
  'media-player': Player,
  'message-thread': Thread,
  scheduler: Week,
  sidebar: Shell,
  splitter: TestSplitter,
  stepper: Checkout,
  stories: Stories,
  'swipe-actions': Page,
  'table-of-contents': Doc,
  'tag-group': Filters,
  timer: Timer,
  treegrid: Rows,
  'zoomable-view': View,
}

const examples: Record<string, [string, any, any]> = {
  accordion: ['value', [], ['a']],
  'alphabet-index': ['value', 'A', 'B'],
  'animated-image': ['playing', false, true],
  'announcement-banner': ['dismissed', [], ['outage']],
  'calendar-heatmap': ['value', null, '2026-11-09'],
  'camera-capture': ['deviceId', null, 'a'],
  carousel: ['value', 0, 1],
  checkbox: ['checked', false, true],
  'checkbox-group': ['value', [], ['pear']],
  collapsible: ['open', false, true],
  composite: ['highlightedIndex', 0, 1],
  'data-table': ['value', null, 'alan'],
  'drill-down-menu': ['path', [], ['men']],
  'file-upload': ['value', [], [new File(['test'], 'a.txt')]],
  'focus-trap': ['active', true, false],
  'grid-list': ['value', null, 'report'],
  'image-compare': ['value', 30, 60],
  'image-cropper': ['value', INITIAL, { ...INITIAL, x: 10 }],
  'json-tree-view': ['expanded', [], ['/a']],
  'list-detail': ['value', null, 'a'],
  'context-menu': ['open', true, false],
  menu: ['open', true, false],
  'week-picker': ['value', null, '2026-11-08'],
  rating: ['value', null, 1],
  log: ['following', true, false],
  marquee: ['playing', false, true],
  'media-player': ['muted', false, true],
  'message-thread': ['following', true, false],
  'phone-input': ['value', '', '+14155551234'],
  pagination: ['value', 1, 2],
  'reasoning-disclosure': ['open', false, true],
  repeater: ['value', LINES, LINES.slice(1)],
  scheduler: ['date', '2026-11-11', '2026-11-12'],
  'search-highlight': ['query', '', 'pear'],
  'segment-group': ['value', 'day', 'month'],
  sidebar: ['open', true, false],
  'signature-pad': ['value', [LINE], []],
  'sortable-list': ['value', FRUITS, FRUITS.toReversed()],
  splitter: ['value', { a: 50, b: 50 }, { a: 40, b: 60 }],
  stepper: ['value', 'address', 'payment'],
  stories: ['value', 0, 1],
  'swipe-actions': ['openSide', null, 'start'],
  switch: ['checked', false, true],
  tabs: ['value', 'a', 'b'],
  'tags-input': ['value', [], ['pear']],
  timer: ['value', { elapsed: 0, startedAt: null }, { elapsed: 1000, startedAt: null }],
  toggle: ['pressed', false, true],
  'toggle-group': ['value', [], ['pear']],
  'token-field': ['value', [], [text('a')]],
  'transfer-list': ['value', [], ['Leather seats']],
  treegrid: ['value', null, 'docs'],
  'wheel-picker': ['value', '09', '12'],
  'zoomable-view': ['zoom', 1, 2],
}

export function sample(id: string, P: any): [string, any, any] {
  if (examples[id]) return examples[id]
  if (id === 'navigation-menu') return ['value', 'a', null]
  if (
    P.Popup &&
    !P.Input &&
    !P.Segment &&
    !['select', 'color-picker', 'cascader', 'tree-select', 'phone-input'].includes(id)
  )
    return ['open', true, false]
  if (['spotlight', 'floating-panel', 'tour', 'lightbox'].includes(id)) return ['open', true, false]
  const next = editValue(id, null)
  return [
    'value',
    typeof next === 'number'
      ? 0
      : [
            'input',
            'field',
            'mention-input',
            'prompt-input',
            'search-field',
            'textarea-autosize',
            'password-input',
            'inline-completion',
            'masked-input',
            'payment-card',
            'otp-field',
            'editable',
            'autocomplete',
            'spotlight',
          ].includes(id)
        ? ''
        : null,
    next,
  ]
}

export function control(id: string, P: any, props: Record<string, any>) {
  if (id === 'marquee')
    return (
      <P.Root {...props}>
        <P.PlayControl>Play</P.PlayControl>
      </P.Root>
    )
  const Fixture = fixtures[id]
  if (Fixture) return <Fixture rootProps={props} />
  if (P.Popup && (sample(id, P)[0] === 'open' || id === 'navigation-menu'))
    return popup(id, P, props)
  switch (id) {
    case 'inline-completion':
    case 'password-input':
    case 'field': {
      const Input = id === 'field' ? P.Control : P.Input
      const { onSuggestionChange, onVisibleChange, ...inputProps } = props
      const root =
        id === 'inline-completion'
          ? { onSuggestionChange }
          : id === 'password-input'
            ? { onVisibleChange }
            : {}
      return (
        <P.Root {...root}>
          <Input name="choice" aria-label="Name" {...inputProps} />
        </P.Root>
      )
    }
    case 'prompt-input':
      return (
        <P.Root>
          <P.Input aria-label="Name" {...props} />
        </P.Root>
      )
    case 'toggle':
      return <P {...props}>Action</P>
    case 'toggle-group':
    case 'focus-trap':
      return (
        <P {...props}>
          <button type="button">Action</button>
        </P>
      )
    case 'tabs':
      return (
        <P.Root {...props}>
          <P.List>
            <P.Tab value="a">A</P.Tab>
            <P.Tab value="b">B</P.Tab>
          </P.List>
        </P.Root>
      )
    case 'accordion':
      return (
        <P.Root {...props}>
          <P.Item value="a">
            <P.Header>
              <P.Trigger>A</P.Trigger>
            </P.Header>
            <P.Panel>Body</P.Panel>
          </P.Item>
        </P.Root>
      )
    case 'collapsible':
    case 'reasoning-disclosure':
      return (
        <P.Root {...props}>
          <P.Trigger>Open</P.Trigger>
          <P.Panel>Body</P.Panel>
        </P.Root>
      )
    case 'pagination':
      return (
        <P.Root count={10} {...props}>
          <P.Next>Next</P.Next>
        </P.Root>
      )
    case 'animated-image':
      return <P.Root {...props} />
    case 'color-picker':
      return (
        <P.Root name="choice" {...props}>
          <P.Trigger>Open</P.Trigger>
        </P.Root>
      )
    case 'emoji-picker':
      return editor(id, P, props)
    case 'wheel-picker':
      return field(id, P, { ...props, form: 'owner' })
    default:
      return field(id, P, { name: 'choice', ...props })
  }
}

export function instance(id: string) {
  const name =
    (
      { 'wheel-picker': 'wheel-picker-column', 'payment-card': 'payment-card-number' } as Record<
        string,
        string
      >
    )[id] ?? id
  const kept = [...realm.kept]
  const target =
    kept.find((i) => i.primitive.name === name) ??
    kept.find((i) => i.primitive.name.startsWith(name + '-'))
  if (!target) throw new Error('Find ' + id + ' among ' + kept.map((i) => i.primitive.name))
  return target as any
}

export function changeContract(id: string, P: any, cancel: boolean) {
  if (['image-cropper', 'media-player', 'truncated-text'].includes(id)) {
    describe(id, () => {
      if (id === 'image-cropper') setupLayout()
      if (id === 'media-player') useFakeMedia()
      if (id === 'truncated-text') useLayout()
      testChange(id, P, cancel)
    })
  } else testChange(id, P, cancel)
}

function testChange(id: string, P: any, cancel: boolean) {
  it(`${id} keeps the last ${cancel ? 'uncanceled' : 'parent'} value`, async () => {
    const [key, start, next] = sample(id, P)
    const callbacks: Record<string, string[]> =
      reasonsByPart[id as keyof typeof reasonsByPart] ?? {}
    const others = cancel ? additionalChanges(callbacks, key) : null
    const edit = cancel ? editorRequest(id) : null
    const actionsRef = { current: null as any }
    const web = !!customElements.get('hamur-' + id)
    const request = vi.fn((_value: any, details: any) => {
      if (cancel || web) details.cancel()
    })
    function Parent({ value }: { value: any }) {
      const widget = control(id, P, {
        ...others?.props,
        ...(id === 'truncated-text' && !cancel
          ? { actionsRef }
          : id === 'file-upload'
            ? { actionsRef, multiple: true }
            : {}),
        [cancel ? defaultKey(key) : key]: value,
        [changeKey(key)]: request,
      })
      return id === 'prompt-input' ? widget : <form id="owner">{widget}</form>
    }
    const { setProps } = await render(<Parent value={start} />)
    if (id === 'image-cropper') await measure()
    if (id === 'truncated-text') await measured()
    if (id === 'table-of-contents') await nextFrame()
    if (id === 'token-field') await focusToken()
    if (id === 'focus-trap' || key === 'open') await nextFrame()
    if (id === 'focus-trap') await perform(() => screen.getByText('Action').focus())
    if (key === 'open')
      await perform(() =>
        document.querySelector<HTMLElement>('[data-testid=popup] button')?.focus(),
      )
    await settle()
    const form = document.querySelector('form')!
    const submitted = () => Array.from(new FormData(form))
    const input = document.querySelector<HTMLInputElement>(inputSelector)
    const native = [
      'input',
      'field',
      'prompt-input',
      'mention-input',
      'textarea-autosize',
      'inline-completion',
      'password-input',
    ].includes(id)
    const target =
      native && !['password-input', 'inline-completion', 'mention-input'].includes(id)
        ? null
        : instance(id)
    const descriptor = target?.primitive.options[key]

    const read = () => {
      if (native) return input!.value
      if (id === 'composite') return item().getAttribute('tabindex') === '0' ? 0 : 1
      if (id === 'media-player') return media().muted
      if (id === 'image-cropper')
        return getImageCropperPartModel(target.state, target.options).value
      if (id === 'signature-pad')
        return JSON.parse(String(new FormData(form).get('choice') || '[]'))
      if (id === 'token-field') return shown() ? [text(shown())] : []
      if (id === 'navigation-menu') return target.state.value.value
      return target.state[key]
    }
    const documented =
      callbacks['Root.' + changeKey(key)] ??
      Object.entries(callbacks).find(([name]) => name.endsWith('.' + changeKey(key)))?.[1]

    const reasons = edit
      ? ['input-change', ...documented!.filter((reason) => reason !== 'input-change')]
      : (documented ?? descriptor?.reasons ?? ['none'])
    expect(reasons.length).toBeGreaterThan(0)
    const before = read()
    const data = submitted()
    expect(before, 'initial').toEqual(start)
    expect(start).not.toEqual(next)
    for (const reason of cancel ? reasons : [reasons[0], reasons[0]]) {
      if (id === 'composite') await perform(() => item().focus())
      request.mockClear()
      const focus = document.activeElement
      const event = new Event('change')
      if (edit && reason !== 'input-change') await perform(() => edit(next, reason, event))
      else if (native) await fireEvent.input(input!, { target: { value: next } })
      else if (id === 'file-upload' && !cancel) {
        await perform(() => actionsRef.current.add(next))
        await realWait(1)
      } else if (id === 'truncated-text' && cancel)
        await perform(() => target.api.store.setOpen(next, createChangeEventDetails(reason, event)))
      else if (id === 'truncated-text') await perform(() => actionsRef.current.close())
      else if (id === 'navigation-menu')
        await perform(() => target.api.setValue(next, createChangeEventDetails(reason, event)))
      else if (id === 'media-player' && cancel)
        await perform(() => target.api.controller.toggleMuted(reason, event))
      else if (id === 'media-player') await fireEvent.click(screen.getByTestId('mute'))
      else if (id === 'composite' && cancel && reason === 'focus-in')
        await perform(() => target.api.roving.onItemFocus(screen.getByTestId('item-B'), event))
      else if (id === 'composite' && cancel && reason === 'none')
        await perform(() => target.api.roving.highlight(next))
      else if (id === 'composite')
        await fireEvent.keyDown(screen.getByTestId('item-A'), { key: 'ArrowRight' })
      else if (key === 'open' && !descriptor?.controlled)
        await perform(() => target.api.setOpen(next, createChangeEventDetails(reason, event)))
      else if (id === 'signature-pad')
        await perform(() => target.api.setValue(next, createChangeEventDetails(reason, event)))
      else if (id === 'token-field') await typeToken('a')
      else if (id === 'image-cropper' && cancel)
        await perform(() => target.api.controller.request({ crop: next }, reason, event))
      else if (id === 'image-cropper')
        await perform(() => target.api.controller.actions.setValue(next))
      else await perform(() => target.api['~change'](key, next, { event, reason }))
      if (id === 'token-field') await wait(60)
      await settle()
      expect(request, 'request ' + reason).toHaveBeenCalledOnce()
      expect(request.mock.calls[0][0]).toEqual(next)
      if (cancel) expect(request.mock.calls[0][1].reason).toBe(reason)
      expect(read(), reason).toEqual(before)
      expect(submitted(), reason).toEqual(data)
      if (cancel) expect(document.activeElement === focus, reason + ' focus').toBe(true)
    }
    await others?.check(target, submitted)
    if (!cancel) {
      request.mockClear()
      await setProps({ value: next })
      await waitFor(() => expect(read(), 'accepted').toEqual(next))
      expect(request).not.toHaveBeenCalled()
    }
  })
}
