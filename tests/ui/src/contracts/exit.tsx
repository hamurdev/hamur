import { createRenderer } from '#test-utils'
import { screen, waitFor } from '@mui/internal-test-utils'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { deferred } from '../action-contract'
import { Cited } from '../citation/fixtures'
import { ITEMS } from '../lightbox/fixtures'
import { Basic as Mentions, type as mention } from '../mention-input/fixtures'
import { perform, settle } from '../neutral/timing'
import { People as Tokens, type as token } from '../token-field/fixtures'
import { Scene as Parts, measured, useLayout } from '../truncated-text/fixtures'

const { render } = createRenderer()

export function popup(id: string, P: any, props: Record<string, unknown>) {
  if (id === 'citation') return <Cited rootProps={props} />
  if (id === 'truncated-text') return <Parts rootProps={props} />
  if (id === 'mention-input') return <Mentions rootProps={props} />
  if (id === 'token-field') return <Tokens rootProps={props} />
  if (id === 'navigation-menu')
    return (
      <P.Root {...props}>
        <P.List>
          <P.Item value="a">
            <P.Trigger>Open</P.Trigger>
            <P.Content>Page</P.Content>
          </P.Item>
        </P.List>
        <P.Positioner>
          <P.Popup data-testid="popup">
            <P.Viewport />
          </P.Popup>
        </P.Positioner>
      </P.Root>
    )
  const extra =
    id === 'tour'
      ? { steps: [{ id: 'one' }, { id: 'two' }] }
      : id === 'lightbox'
        ? { items: ITEMS }
        : id === 'cascader'
          ? { items: ['one'] }
          : {}
  const content = (
    <P.Popup data-testid="popup" aria-label="Settings">
      {id === 'spotlight' && <P.Close>Close</P.Close>}
      {P.Title && <P.Title>Settings</P.Title>}
      {id === 'popconfirm' && <P.Cancel>Cancel</P.Cancel>}
      <button type="button">Done</button>
    </P.Popup>
  )
  return (
    <P.Root {...extra} {...props}>
      {['combobox', 'autocomplete'].includes(id) && <P.Input aria-label="Search" />}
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

export function exitContract(id: string, P: any) {
  if (id === 'truncated-text') {
    describe(id, () => {
      useLayout()
      testExit(id, P)
    })
  } else testExit(id, P)
}

function testExit(id: string, P: any) {
  it(`${id} abandons an unfinished exit on reopen and on removal`, async () => {
    const actionsRef = { current: null as { unmount(): void } | null }
    const complete = vi.fn()
    const type = id === 'mention-input' ? mention : id === 'token-field' ? token : null
    function Page({ open }: { open: boolean }) {
      const props = type ? {} : id === 'navigation-menu' ? { value: open ? 'a' : null } : { open }
      return popup(id, P, {
        ...props,
        ...(id === 'dialog' ? { actionsRef } : {}),
        onOpenChangeComplete: complete,
      })
    }
    const { user, setProps, unmount } = await render(<Page open={false} />)
    if (id === 'truncated-text') await measured()
    if (!type) await setProps({ open: true })
    const openEditor = async () => {
      if (!type) return
      await user.click(screen.getByTestId('input'))
      await type(screen.queryByTestId('popup') ? ' @' : '@')
    }
    await openEditor()
    const panel = await screen.findByTestId('popup')
    const opened = async () => {
      await waitFor(() => expect(panel).not.toHaveAttribute('data-closed'))
      if (id !== 'navigation-menu')
        await waitFor(() => expect(complete).toHaveBeenLastCalledWith(true))
      complete.mockClear()
    }
    await opened()
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'getAnimations')
    vi.stubGlobal('BASE_UI_ANIMATIONS_DISABLED', false)
    let pending: ReturnType<typeof deferred> | undefined
    const observed = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'getAnimations', {
      configurable: true,
      value() {
        if (!pending) return []
        observed()
        return [{ finished: pending.promise }]
      },
    })
    onTestFinished(() => {
      vi.unstubAllGlobals()
      if (original) Object.defineProperty(HTMLElement.prototype, 'getAnimations', original)
      else Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations')
    })
    const close = async () => {
      pending = deferred()
      observed.mockClear()
      if (type) await user.keyboard('{Escape}')
      else await setProps({ open: false })
      await waitFor(() => expect(observed).toHaveBeenCalled())
      expect(panel).toBeInTheDocument()
      expect(complete).not.toHaveBeenCalledWith(false)
      const release = pending.resolve
      pending = undefined
      return release
    }
    const first = await close()
    if (type) await openEditor()
    else await setProps({ open: true })
    if (id === 'dialog') await perform(() => actionsRef.current!.unmount())
    await perform(first)
    await opened()
    expect(screen.getByTestId('popup')).toBe(panel)
    const last = await close()
    await perform(() => unmount())
    const focus = document.activeElement
    complete.mockClear()
    await perform(last)
    await settle()
    expect(panel).not.toBeInTheDocument()
    expect(complete).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(focus)
  })
}
