import { describe, expect, it } from 'vitest'
import { Rating } from '@base-ui/react/rating'
import { createRenderer, mockRuntimeLocale } from '#test-utils'

describe('Rating server-side rendering', () => {
  const { render, renderToString } = createRenderer()

  it('uses the runtime locale for fractional stars only after hydration', async () => {
    mockRuntimeLocale('de-DE')
    const rating = (
      <Rating.Root aria-label="Rating" defaultValue={0.5} step={0.5} max={1}>
        <Rating.Item value={1}>★</Rating.Item>
      </Rating.Root>
    )
    if (customElements.get('hamur-rating')) {
      const { renderAttributes } = await import('../../../../packages/ui-web/src/server')
      const { ratingPrimitive } = await import('../../../../packages/ui-dom/src/rating')
      const attrs = renderAttributes(
        ratingPrimitive,
        'item',
        { defaultValue: 0.5, max: 1, step: 0.5, locale: 'en-US' },
        { value: 1 },
      )
      expect(attrs).toContain('aria-label="0.5 stars"')
      const client = await render(rating)
      const item = client.container.querySelector('[role="radio"]')
      expect(item).toHaveAttribute('aria-label', '0,5 stars')
      return
    }
    const { container, hydrate } = await renderToString(rating)
    const star = () => container.querySelector('[role="radio"]')
    expect(star()).toHaveAttribute('aria-label', '0.5 stars')
    await hydrate()
    expect(star()).toHaveAttribute('aria-label', '0,5 stars')
  })
})
