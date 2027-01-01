import { describe, expect, it, vi } from 'vitest'
import { NumberField } from '@base-ui/react/number-field'
import { createRenderer } from '#test-utils'
import { fireEvent, screen } from '@mui/internal-test-utils'
import { tick, useWarningClock } from '../neutral/timing'

const touch = { pointerId: 7, pointerType: 'touch', button: 0 }

function ScrubWithOptionalInput({ ready }: { ready: boolean }) {
  return (
    <NumberField.Root data-testid="root" defaultValue={5}>
      <NumberField.ScrubArea data-testid="area" />
      {ready && <NumberField.Input />}
    </NumberField.Root>
  )
}

describe('Number Field scrubbing', () => {
  const { render } = createRenderer()

  async function start() {
    const onValueCommitted = vi.fn()
    const result = await render(
      <NumberField.Root data-testid="root" defaultValue={5} onValueCommitted={onValueCommitted}>
        <NumberField.ScrubArea data-testid="area" />
        <NumberField.Input />
      </NumberField.Root>,
    )
    const root = screen.getByTestId('root')
    await fireEvent.pointerDown(screen.getByTestId('area'), touch)
    expect(root).toHaveAttribute('data-scrubbing')
    return { ...result, root, onValueCommitted }
  }

  it('ends a scrub before the input mounts and accepts the next scrub', async () => {
    const { setProps } = await render(<ScrubWithOptionalInput ready={false} />)
    const root = screen.getByTestId('root')
    await fireEvent.pointerDown(screen.getByTestId('area'), touch)
    expect(root).toHaveAttribute('data-scrubbing')
    await fireEvent.pointerUp(document.body, touch)
    expect(root).not.toHaveAttribute('data-scrubbing')

    await setProps({ ready: true })
    await fireEvent.pointerDown(screen.getByTestId('area'), touch)
    expect(root).toHaveAttribute('data-scrubbing')
    await fireEvent.pointerCancel(document.body, touch)
    expect(root).not.toHaveAttribute('data-scrubbing')
  })

  it('ignores a second pointer released outside the scrub area', async () => {
    const { root, onValueCommitted } = await start()
    await fireEvent.pointerUp(document.body, { ...touch, pointerId: 8 })
    expect(root).toHaveAttribute('data-scrubbing')
    expect(onValueCommitted).not.toHaveBeenCalled()
    await fireEvent.pointerUp(document.body, touch)
    expect(root).not.toHaveAttribute('data-scrubbing')
  })

  it('ends a scrub when the field becomes read-only', async () => {
    const { root, setProps, onValueCommitted } = await start()
    await setProps({ readOnly: true })
    expect(root).not.toHaveAttribute('data-scrubbing')
    await setProps({ readOnly: false })
    await fireEvent.pointerUp(document.body, touch)
    expect(onValueCommitted).not.toHaveBeenCalled()
  })

  describe('scrub cleanup', () => {
    useWarningClock()

    it('cancels a mouse scrub on hover after a missed release', async () => {
      const onValueChange = vi.fn()
      const onValueCommitted = vi.fn()
      const click = vi.fn()
      await render(
        <NumberField.Root
          data-testid="root"
          defaultValue={5}
          onValueChange={onValueChange}
          onValueCommitted={onValueCommitted}
        >
          <NumberField.ScrubArea data-testid="area" onClick={click} />
          <NumberField.Input />
        </NumberField.Root>,
      )
      const root = screen.getByTestId('root')
      const area = screen.getByTestId('area')
      const mouse = { pointerId: 1, pointerType: 'mouse', button: 0 }
      const lock =
        typeof document.body.requestPointerLock === 'function'
          ? vi.spyOn(document.body, 'requestPointerLock').mockImplementation(() => {
              throw new Error('Denied')
            })
          : undefined
      try {
        await fireEvent.pointerDown(area, { ...mouse, buttons: 1 })
        expect(root).toHaveAttribute('data-scrubbing')
        await fireEvent.pointerMove(document.body, { ...mouse, buttons: 0, movementX: 8 })
        expect(root).not.toHaveAttribute('data-scrubbing')
        await fireEvent.pointerUp(document.body, mouse)
        await tick(25)
        expect(onValueChange).not.toHaveBeenCalled()
        expect(onValueCommitted).not.toHaveBeenCalled()
        expect(click).not.toHaveBeenCalled()

        await fireEvent.pointerDown(area, { ...mouse, buttons: 1 })
        await fireEvent.pointerMove(document.body, { ...mouse, buttons: 1, movementX: 8 })
        expect(root).toHaveAttribute('data-scrubbing')
        expect(onValueChange).toHaveBeenCalledTimes(1)
        await fireEvent.pointerUp(document.body, mouse)
        await tick(25)
        expect(onValueCommitted).toHaveBeenCalledTimes(1)
      } finally {
        lock?.mockRestore()
      }
    })

    it('does not click a removed scrub area after release', async () => {
      const { unmount } = await start()
      const click = vi.fn()
      screen.getByTestId('area').addEventListener('click', click)
      await fireEvent.pointerUp(document.body, touch)
      await unmount()
      await tick(1)
      expect(click).not.toHaveBeenCalled()
    })
  })

  it('ends a canceled scrub without committing', async () => {
    const { root, onValueCommitted } = await start()
    await fireEvent.pointerCancel(document.body, touch)
    expect(root).not.toHaveAttribute('data-scrubbing')
    await fireEvent.pointerUp(document.body, touch)
    expect(onValueCommitted).not.toHaveBeenCalled()
  })
})
