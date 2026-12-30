import { act, useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { ChartContainer } from '../../react/chart.tsx'
import { cleanup, render } from './render.tsx'

const gate = vi.hoisted(() => {
  let open!: () => void
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  return { open: () => open(), opened }
})
vi.mock('../../react/chart-unovis.client', async () => {
  await gate.opened
  throw new Error('offline')
})

afterEach(async () => {
  await cleanup()
  vi.unstubAllGlobals()
})

const config = { desktop: { label: 'Desktop', color: 'var(--chart-1)' } }
const data = [{ month: 'January', desktop: 186 }]
const charts = () => [...document.querySelectorAll<HTMLElement>('[data-slot="chart"]')]
const states = () => charts().map((chart) => chart.getAttribute('data-state'))
const element = (onLoadError?: (error: unknown) => void) => (
  <ChartContainer config={config} data={data} index="month" onLoadError={onLoadError} />
)
/** Lets the load settle and React render what follows. */
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)))

it('sets data-state failed and calls the latest onLoadError, or reportError, without retrying', async () => {
  const previous = vi.fn()
  const onLoadError = vi.fn()
  function Chart() {
    const [updated, setUpdated] = useState(false)
    return (
      <>
        <button onClick={() => setUpdated(true)}>Update</button>
        {element(updated ? onLoadError : previous)}
      </>
    )
  }
  const container = await render(<Chart />)
  expect(states()).toEqual(['loading'])
  await act(async () => container.querySelector('button')!.click())
  gate.open()
  await vi.waitFor(async () => {
    await settle()
    expect(states()).toEqual(['failed'])
  })
  expect(previous).not.toHaveBeenCalled()
  expect(onLoadError).toHaveBeenCalledTimes(1)
  expect(onLoadError).toHaveBeenCalledWith(expect.any(Error))

  // The second chart gets the same rejected load: nothing is imported again.
  const report = vi.fn()
  vi.stubGlobal('reportError', report)
  await render(element())
  await vi.waitFor(async () => {
    await settle()
    expect(states()).toEqual(['failed', 'failed'])
  })
  expect(report).toHaveBeenCalledWith(onLoadError.mock.calls[0]![0])
})
