import { expect, it } from 'vitest'
import type { SaveBarActions } from '@hamur/ui-core'
import '../src/save-bar'

it('waits for reconnect to bind an actions ref assigned just after removal', () => {
  const root = document.createElement('hamur-save-bar')
  const first: { current: SaveBarActions | null } = { current: null }
  const next: { current: SaveBarActions | null } = { current: null }
  root.actionsRef = first
  document.body.append(root)
  try {
    expect(first.current?.isDirty()).toBe(false)
    root.remove()
    expect(first.current).toBeNull()
    root.actionsRef = next
    expect(next.current).toBeNull()
    document.body.append(root)
    expect(next.current?.isDirty()).toBe(false)
  } finally {
    root.remove()
  }
  expect(next.current).toBeNull()
})
