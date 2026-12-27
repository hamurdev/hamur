import { describe, expect, it } from 'vitest'
import { Rating } from '@base-ui/react/rating'
import { createRenderer, mockRuntimeLocale } from '#test-utils'

describe('Rating server-side rendering', () => {
  const { renderToString } = createRenderer()

  it('uses the runtime locale for fractional stars only after hydration', async () => {
    mockRuntimeLocale('de-DE')
    const { container, hydrate } = await renderToString(
      <Rating.Root aria-label="Rating" defaultValue={0.5} step={0.5} max={1}>
        <Rating.Item value={1}>★</Rating.Item>
      </Rating.Root>,
    )
    const star = () => container.querySelector('[role="radio"]')
    expect(star()).toHaveAttribute('aria-label', '0.5 stars')
    await hydrate()
    expect(star()).toHaveAttribute('aria-label', '0,5 stars')
  })
})
