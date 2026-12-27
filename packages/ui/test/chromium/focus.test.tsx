import { expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { Button } from '../../react/button.tsx'
import { Input } from '../../react/input.tsx'
import { Switch } from '../../react/switch.tsx'
import { render } from '../react/render.tsx'
import './forced-colors.ts'

it('shows keyboard focus in forced colors when shadows are suppressed', async () => {
  await render(
    <div>
      <Button>Save</Button>
      <Input aria-label="Title" />
      <Switch aria-label="Published" />
    </div>,
  )
  for (const slot of ['button', 'input', 'switch']) {
    await userEvent.tab()
    const active = document.activeElement!
    expect(active.getAttribute('data-slot')).toBe(slot)
    const style = getComputedStyle(active)
    expect(style.outlineStyle).not.toBe('none')
    expect(parseFloat(style.outlineWidth)).toBeGreaterThan(0)
    expect(style.outlineColor).not.toBe(style.backgroundColor)
  }
})

it('retains the outline when a preview reverts its site focus styles', async () => {
  await render(
    <div className="preview">
      <style>{'.preview :focus-visible { outline: revert-layer; outline-offset: revert-layer }'}</style>
      <Button>Save</Button>
    </div>,
  )
  await userEvent.tab()
  expect(getComputedStyle(document.activeElement!).outlineStyle).not.toBe('none')
})
