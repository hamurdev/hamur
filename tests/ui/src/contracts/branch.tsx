import { createRenderer } from '#test-utils'
import { screen } from '@mui/internal-test-utils'
import { expect, it, vi } from 'vitest'
import { perform, settle } from '../neutral/timing'
import { deferred } from '../save-bar/fixtures'

const { render } = createRenderer()

export function removedBranch(id: string, P: any) {
  it(`${id} drops a late success and failure for a removed branch`, async () => {
    const first = deferred<string[]>()
    const second = deferred<string[]>()
    const loadChildren = vi.fn().mockReturnValueOnce(first.promise).mockReturnValue(second.promise)
    const onExpandedChange = vi.fn()
    const onLoadChildrenError = vi.fn()
    function Page({ present }: { present: boolean }) {
      const props = { loadChildren, onExpandedChange, onLoadChildrenError }
      const node = present && (
        <P.Item value="docs" expandable>
          <P.ItemContent>
            <P.ItemToggle data-testid="expand" />
            <P.ItemText>Docs</P.ItemText>
          </P.ItemContent>
        </P.Item>
      )
      if (id === 'tree')
        return (
          <P.Root aria-label="Files" {...props}>
            {node}
          </P.Root>
        )
      return (
        <P.Root defaultOpen {...props}>
          <P.Trigger>Open</P.Trigger>
          <P.Positioner>
            <P.Popup>
              <P.Tree aria-label="Files">{node}</P.Tree>
            </P.Popup>
          </P.Positioner>
        </P.Root>
      )
    }
    const { user, setProps } = await render(<Page present />)
    const remove = async (count: number) => {
      await user.click(await screen.findByTestId('expand'))
      expect(loadChildren).toHaveBeenCalledTimes(count)
      await setProps({ present: false })
      expect(screen.queryByTestId('expand')).toBeNull()
    }
    await remove(1)
    await perform(() => first.resolve(['guide']))
    await settle()
    expect(onExpandedChange).not.toHaveBeenCalled()
    await setProps({ present: true })
    await remove(2)
    await perform(() => second.reject(new Error('stale')))
    await settle()
    expect(onLoadChildrenError).not.toHaveBeenCalled()
    await setProps({ present: true })
    expect(await screen.findByTestId('expand')).not.toHaveAttribute('data-error')
  })
}
