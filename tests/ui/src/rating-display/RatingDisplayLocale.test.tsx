import { describe, expect, it } from 'vitest'
import { RatingDisplay } from '@base-ui/react/rating-display'
import { createRenderer, mockRuntimeLocale } from '#test-utils'

describe('RatingDisplay server-side rendering', () => {
  const { renderToString } = createRenderer()

  it('uses the runtime locale for the rating only after hydration', async () => {
    mockRuntimeLocale('de-DE')
    const { container, hydrate } = await renderToString(
      <RatingDisplay.Root value={4.5}>
        <RatingDisplay.Item index={1}>★</RatingDisplay.Item>
      </RatingDisplay.Root>,
    )
    const image = () => container.querySelector('[role="img"]')
    expect(image()).toHaveAttribute('aria-label', 'Rated 4.5 out of 5')
    await hydrate()
    expect(image()).toHaveAttribute('aria-label', 'Rated 4,5 out of 5')
  })
})
