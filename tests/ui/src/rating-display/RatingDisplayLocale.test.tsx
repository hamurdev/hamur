import { describe, expect, it } from 'vitest'
import { RatingDisplay } from '@base-ui/react/rating-display'
import { createRenderer, mockRuntimeLocale } from '#test-utils'

describe('RatingDisplay server-side rendering', () => {
  const { render, renderToString } = createRenderer()

  it('uses the runtime locale for the rating only after hydration', async () => {
    mockRuntimeLocale('de-DE')
    const rating = (
      <RatingDisplay.Root value={4.5}>
        <RatingDisplay.Item index={1}>★</RatingDisplay.Item>
      </RatingDisplay.Root>
    )
    if (customElements.get('hamur-rating-display')) {
      const { renderAttributes } = await import('../../../../packages/ui-web/src/server')
      const { ratingDisplayPrimitive } =
        await import('../../../../packages/ui-dom/src/rating-display')
      const attrs = renderAttributes(ratingDisplayPrimitive, 'root', {
        value: 4.5,
        locale: 'en-US',
      })
      expect(attrs).toContain('aria-label="Rated 4.5 out of 5"')
      const client = await render(rating)
      const root = client.container.querySelector('[role="img"]')
      expect(root).toHaveAttribute('aria-label', 'Rated 4,5 out of 5')
      return
    }
    const { container, hydrate } = await renderToString(rating)
    const image = () => container.querySelector('[role="img"]')
    expect(image()).toHaveAttribute('aria-label', 'Rated 4.5 out of 5')
    await hydrate()
    expect(image()).toHaveAttribute('aria-label', 'Rated 4,5 out of 5')
  })
})
