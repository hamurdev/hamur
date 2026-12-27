import { describe, expect, it, vi } from 'vitest'
import { NumberField } from '@base-ui/react/number-field'
import { createRenderer } from '#test-utils'
import { fireEvent, screen } from '@mui/internal-test-utils'
import { tick } from '../neutral/timing'

describe('Number Field touch steppers', () => {
  const { render, clock } = createRenderer()
  clock.withFakeTimers()

  const touch = { pointerId: 7, pointerType: 'touch', button: 0 }

  async function start() {
    const onValueCommitted = vi.fn()
    await render(
      <NumberField.Root defaultValue={5} onValueCommitted={onValueCommitted}>
        <NumberField.Input />
        <NumberField.Increment data-testid="increase" />
      </NumberField.Root>,
    )
    const button = screen.getByTestId('increase')
    await fireEvent.pointerDown(button, touch)
    await fireEvent.touchStart(button)
    return { button, input: screen.getByRole('textbox'), onValueCommitted }
  }

  it.each([10, 100])('stops a touch canceled after %i ms', async (delay) => {
    const { button, input, onValueCommitted } = await start()
    await tick(delay)
    await fireEvent.pointerCancel(button, touch)
    await fireEvent.touchCancel(button)
    await tick(700)
    await fireEvent.pointerUp(document.body, { ...touch, pointerId: 8 })
    expect(input).toHaveValue(delay === 10 ? '5' : '6')
    expect(onValueCommitted).not.toHaveBeenCalled()
  })

  it('does not commit a hold when another finger lifts', async () => {
    const { button, onValueCommitted } = await start()
    await tick(100)
    await fireEvent.pointerUp(document.body, { ...touch, pointerId: 8 })
    expect(onValueCommitted).not.toHaveBeenCalled()
    await fireEvent.pointerUp(button, touch)
    expect(onValueCommitted).toHaveBeenCalledTimes(1)
  })
})
