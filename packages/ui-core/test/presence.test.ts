import { describe, expect, it } from 'vitest'
import { getPresenceFocusWarning } from '../src/index'

describe('getPresenceFocusWarning', () => {
  it('starts with Base UI: and names the part, the cause and what to do', () => {
    const message = getPresenceFocusWarning()

    expect(message.startsWith('Base UI: ')).toBe(true)
    expect(message).toBe(
      'Base UI: Presence started its exit while focus was inside it, so focus moves to the ' +
        'document body when the element becomes inert. Keyboard and screen reader users lose ' +
        'their place. Move focus to another element before setting `present` to false.',
    )
  })

  it('returns the same text each time', () => {
    expect(getPresenceFocusWarning()).toBe(getPresenceFocusWarning())
  })
})
