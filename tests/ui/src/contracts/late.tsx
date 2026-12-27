import { createRenderer } from '#test-utils'
import { fireEvent, screen, waitFor } from '@mui/internal-test-utils'
import { describe, expect, it, vi } from 'vitest'
import { LazyLocation, openPopup } from '../cascader/fixtures'
import { Posts, clickTrigger, createSource, fail, sentinel } from '../infinite-scroll/fixtures'
import { Basic as Copy, stubClipboard, statuses, trigger } from '../clipboard/fixtures'
import { Picker, createLargeEmojiFixture, emojiFixture, cells } from '../emoji-picker/fixtures'
import { Completion, edit, ghost, requests } from '../inline-completion/fixtures'
import { Basic as Player, useFakeMedia, volumeInput } from '../media-player/fixtures'
import { Prompt, input as prompt, key as press, typeText } from '../prompt-input/fixtures'
import { defaultKey } from '../../../../packages/ui-core/src/primitive/options'
import { perform, settle } from '../neutral/timing'
import { PhoneFixture, metadata } from '../phone-input/fixtures'
import { Scene } from '../popconfirm/fixtures'
import { Page, deferred, input as saveInput, saveButton } from '../save-bar/fixtures'
import { Files, toggle } from '../treegrid/fixtures'
import { removedBranch } from './branch'
import { control, instance, sample } from './change'

const { render } = createRenderer()

export function lateContract(id: string, P: any) {
  if (id === 'tree' || id === 'tree-select') removedBranch(id, P)
  if (id === 'media-player')
    describe(id, () => {
      useFakeMedia()
      testLate(id, P)
    })
  else testLate(id, P)
}

function testLate(id: string, P: any) {
  it(`${id} drops a late result when its request no longer owns the target`, async () => {
    const error = vi.fn()
    const first = deferred<any>()
    const last = deferred<any>()
    const run = vi.fn().mockReturnValueOnce(first.promise).mockReturnValue(last.promise)
    const remove = async (
      unmount: () => void,
      pending: ReturnType<typeof deferred<any>>,
      signal?: AbortSignal,
      result: unknown = [],
    ) => {
      await perform(unmount)
      const focus = document.activeElement
      if (signal) expect(signal.aborted).toBe(true)
      await perform(() => pending.resolve(result))
      await settle()
      expect(error).not.toHaveBeenCalled()
      expect(document.activeElement === focus).toBe(true)
    }
    if (['form', 'button', 'prompt-input', 'slider', 'number-field', 'media-player'].includes(id)) {
      const props = { valueCommittedAction: run, onActionError: error }
      const page =
        id === 'button' ? (
          <P clickAction={run} onActionError={error}>
            Save
          </P>
        ) : id === 'form' ? (
          <P submitAction={run} onActionError={error}>
            <button type="submit">Save</button>
          </P>
        ) : id === 'prompt-input' ? (
          <Prompt rootProps={{ submitAction: run, onActionError: error }} />
        ) : id === 'media-player' ? (
          <Player volumeProps={props} />
        ) : (
          control(id, P, { ...props, defaultValue: 5 })
        )
      const { user, unmount } = await render(page)
      if (id === 'form' || id === 'button') await user.click(screen.getByText('Save'))
      else if (id === 'prompt-input') {
        await typeText(prompt(), 'Hello')
        await press(prompt(), 'Enter')
      } else {
        const target =
          id === 'media-player'
            ? volumeInput()
            : id === 'slider'
              ? screen.getByRole('slider')
              : screen.getByRole('textbox')
        await perform(() => target.focus())
        await user.keyboard(
          id === 'number-field' ? '{ArrowUp}' : id === 'slider' ? '{ArrowRight}' : '{ArrowLeft}',
        )
      }
      await waitFor(() => expect(run).toHaveBeenCalledOnce())
      await remove(unmount, first, run.mock.calls[0][1].signal)
      return
    }
    if (id === 'clipboard') {
      const status = vi.fn()
      const { user, unmount } = await render(<Copy rootProps={{ onStatusChange: status }} />)
      const clipboard = stubClipboard({ outcome: 'pending' })
      await user.click(trigger())
      expect(statuses(status)).toEqual(['copying'])
      await perform(unmount)
      await clipboard.settle()
      await settle()
      expect(statuses(status)).toEqual(['copying'])
      return
    }
    if (id === 'file-upload') {
      const actionsRef = { current: null as any }
      const { unmount } = await render(
        <P.Root
          actionsRef={actionsRef}
          validate={run}
          onValueChange={error}
          onFileReject={error}
        />,
      )
      await perform(() => actionsRef.current.add([new File(['test'], 'a.txt')]))
      expect(run).toHaveBeenCalledOnce()
      await remove(unmount, first, undefined, null)
      return
    }
    if (id === 'emoji-picker') {
      const { unmount, setProps } = await render(<Picker rootProps={{ data: run }} />)
      await waitFor(() => expect(run).toHaveBeenCalledOnce())
      await setProps({ rootProps: { data: emojiFixture } })
      await waitFor(() => expect(cells().length).toBeGreaterThan(0))
      await perform(() => first.reject(new Error('stale')))
      expect(document.querySelector('[data-testid=error]:not([hidden])')).toBeNull()
      expect(cells().length).toBeGreaterThan(0)
      await setProps({ rootProps: { data: createLargeEmojiFixture(1, 2) } })
      await waitFor(() => expect(cells()).toHaveLength(2))
      await perform(unmount)
      const pending = await render(<Picker rootProps={{ data: run }} />)
      await waitFor(() => expect(run).toHaveBeenCalledTimes(2))
      await remove(pending.unmount, last, undefined, emojiFixture)
      return
    }
    if (id === 'popconfirm') {
      const { user, setProps, unmount } = await render(
        <Scene rootProps={{ open: true, onConfirm: run, onOpenChange: error }} />,
      )
      const show = (open: boolean) =>
        setProps({ rootProps: { open, onConfirm: run, onOpenChange: error } })
      await user.click(screen.getByTestId('confirm'))
      await show(false)
      expect(run.mock.calls[0][0].signal.aborted).toBe(true)
      await show(true)
      await user.click(screen.getByTestId('confirm'))
      expect(run).toHaveBeenCalledTimes(2)
      await perform(() => first.resolve(undefined))
      expect(screen.getByTestId('confirm')).toHaveAttribute('aria-disabled', 'true')
      await remove(unmount, last, run.mock.calls[1][0].signal)
      return
    }
    if (id === 'inline-completion') {
      const { calls, suggestionAction } = requests()
      const { unmount } = await render(<Completion rootProps={{ suggestionAction, delay: 0 }} />)
      const ask = async (value: string, count: number) => {
        await edit(value)
        await waitFor(() => expect(calls).toHaveLength(count))
      }
      await ask('old', 1)
      await ask('new', 2)
      await perform(() => calls[1].resolve(' result'))
      await perform(() => calls[0].resolve(' stale'))
      expect(ghost()).toHaveTextContent('result')
      expect(calls[0].signal.aborted).toBe(true)
      await ask('third', 3)
      await perform(unmount)
      expect(calls[2].signal.aborted).toBe(true)
      await perform(() => calls[2].resolve(' stale'))
      return
    }
    if (id === 'infinite-scroll') {
      const source = createSource({ mode: 'promise' })
      const actionsRef = { current: null as any }
      const { user, unmount } = await render(
        <Posts source={source} rootProps={{ actionsRef, mode: 'manual' }} />,
      )
      await clickTrigger(user)
      await perform(() => actionsRef.current.reset())
      expect(source.calls[0].signal.aborted).toBe(true)
      await fail(source)
      expect(sentinel()).toHaveAttribute('data-status', 'idle')
      await clickTrigger(user)
      await perform(unmount)
      expect(source.calls[1].signal.aborted).toBe(true)
      await fail(source)
      return
    }
    if (id === 'save-bar') {
      const { unmount } = await render(<Page root={{ saveAction: run }} />)
      await settle()
      await fireEvent.input(saveInput('name'), { target: { value: 'Grace' } })
      await fireEvent.click(saveButton())
      await waitFor(() => expect(run).toHaveBeenCalledOnce())
      await remove(unmount, first, run.mock.calls[0][1].signal)
      return
    }
    if (id === 'field') {
      const third = deferred<any>()
      const { unmount } = await render(
        <P.Root validate={run} validationMode="onChange">
          <P.Control aria-label="Code" />
          <P.Error />
        </P.Root>,
      )
      const input = screen.getByRole('textbox')
      for (const value of ['one', 'two', 'three']) {
        await fireEvent.input(input, { target: { value } })
        await waitFor(() => expect(run).toHaveBeenCalledWith(value, expect.anything()))
        if (value === 'two') {
          await perform(() => last.resolve('current'))
          await screen.findByText('current')
          await perform(() => first.resolve('stale'))
          expect(screen.queryByText('stale')).toBeNull()
          run.mockReturnValue(third.promise)
        }
      }
      await remove(unmount, third)
      return
    }
    if (id === 'phone-input') {
      const minimal = { US: { callingCode: '1' }, TR: { callingCode: '90' } }
      const props = { metadata: minimal, loadMetadata: run, onValueChange: error }
      const { setProps, unmount } = await render(
        <PhoneFixture rootProps={{ ...props, value: '+14155551234' }} />,
      )
      await waitFor(() => expect(run).toHaveBeenCalledOnce())
      await setProps({ rootProps: { ...props, value: '+905321234567' } })
      await waitFor(() => expect(run).toHaveBeenCalledTimes(2))
      const input = screen.getByTestId('input') as HTMLInputElement
      const value = input.value
      await perform(() => first.resolve({ US: metadata.US }))
      expect(input.value).toBe(value)
      await remove(unmount, last)
      return
    }
    if (['tree', 'treegrid', 'tree-select', 'cascader'].includes(id)) {
      const props = { loadChildren: run, onLoadChildrenError: error }
      const item =
        id === 'tree' || id === 'tree-select' ? (
          <P.Item value="docs" expandable>
            <P.ItemContent>
              <P.ItemToggle data-testid="toggle-docs" />
              <P.ItemText>Docs</P.ItemText>
            </P.ItemContent>
          </P.Item>
        ) : null
      const page =
        id === 'cascader' ? (
          <LazyLocation load={run} />
        ) : id === 'treegrid' ? (
          <Files rootProps={{ ...props, getItemChildren: () => null }} />
        ) : id === 'tree-select' ? (
          <P.Root defaultOpen {...props}>
            <P.Trigger>Open</P.Trigger>
            <P.Positioner>
              <P.Popup>
                <P.Tree aria-label="Files">{item}</P.Tree>
              </P.Popup>
            </P.Positioner>
          </P.Root>
        ) : (
          <P.Root aria-label="Files" {...props}>
            {item}
          </P.Root>
        )
      const { user, unmount } = await render(page)
      const body = document.querySelector<any>('hamur-treegrid tbody')
      if (body)
        await perform(() => {
          body.renderRow = ({ value }: { value: string }) => {
            const row = document.createElement('tr')
            row.innerHTML =
              '<th data-slot="treegrid-row-header"><hamur-treegrid-row-toggle>+</hamur-treegrid-row-toggle></th><td data-slot="treegrid-cell">1 KB</td>'
            row
              .querySelector('hamur-treegrid-row-toggle')!
              .setAttribute('data-testid', 'toggle-' + value)
            return row
          }
        })
      if (id === 'cascader') {
        await openPopup(user)
        await user.keyboard('{ArrowDown}')
      } else {
        await user.click(toggle('docs'))
        await user.click(toggle('docs'))
        await user.click(toggle('docs'))
      }
      expect(run).toHaveBeenCalledTimes(2)
      expect(run.mock.calls[0][1].signal.aborted).toBe(true)
      await perform(() => first.reject(new Error('stale')))
      expect(document.querySelector('[data-loading]')).toBeTruthy()
      await remove(unmount, last, run.mock.calls[1][1].signal)
      return
    }
    const [key, start, next] = sample(id, P)
    const { unmount } = await render(
      control(id, P, {
        [defaultKey(key)]: start,
        [key + 'ChangeAction']: run,
        onActionError: error,
      }),
    )
    const target = instance(id)
    const request = (value: any) =>
      perform(() =>
        target.api['~change'](key, value, { event: new Event('change'), reason: 'none' }),
      )
    await request(next)
    expect(run).toHaveBeenCalledOnce()
    await request(start)
    expect(target.state[key]).toEqual(start)
    await perform(() => first.resolve(undefined))
    await waitFor(() => expect(run).toHaveBeenCalledTimes(2))
    expect(target.state[key]).toEqual(start)
    await remove(unmount, last, run.mock.calls[1][1].signal)
  })
}
