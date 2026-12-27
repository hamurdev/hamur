import { afterEach, expect, it } from 'vitest'
import { Badge } from '../../react/badge.tsx'
import { Select, SelectTrigger, SelectValue } from '../../react/select.tsx'
import { cleanup, render } from '../react/render.tsx'

afterEach(cleanup)

it.each(['badge', 'select-value'])('keeps enlarged text inside %s', async (slot) => {
  const container = await render(
    <div>
      <Badge>Secondary</Badge>
      <Select>
        <SelectTrigger aria-label="Fruit">
          <SelectValue placeholder="Select a fruit" />
        </SelectTrigger>
      </Select>
    </div>,
  )
  const part = container.querySelector<HTMLElement>(`[data-slot="${slot}"]`)!
  part.style.fontSize = `${parseFloat(getComputedStyle(part).fontSize) * 2}px`
  const range = document.createRange()
  range.selectNodeContents(part)
  const text = range.getBoundingClientRect()
  const box = part.getBoundingClientRect()
  expect(text.height).toBeGreaterThan(0)
  expect(text.top).toBeGreaterThanOrEqual(box.top - 1)
  expect(text.bottom).toBeLessThanOrEqual(box.bottom + 1)
})
