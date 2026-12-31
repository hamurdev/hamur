import { afterEach, describe, expect, it } from 'vitest'
import '../src/timer/index'

afterEach(() => {
  document.body.innerHTML = ''
})

describe('Timer Value', () => {
  it.each([
    { name: 'empty', content: '', expected: '1:30' },
    { name: 'indented', content: '\n  <!-- time -->\n', expected: '1:30' },
    { name: 'custom text', content: 'Time remaining', expected: 'Time remaining' },
    { name: 'a segment', content: '<hamur-timer-segment unit="seconds" />', expected: '30' },
  ])('draws the correct time for $name content', async ({ content, expected }) => {
    const root = document.createElement('hamur-timer')
    root.setAttribute('duration', '90000')
    root.setAttribute('locale', 'en-US')
    const value = document.createElement('hamur-timer-value')
    value.setAttribute('aria-label', 'Time left')
    value.innerHTML = content
    const original = [...value.childNodes]
    root.append(value)
    document.body.append(root)
    await new Promise((resolve) => setTimeout(resolve))
    expect(value.querySelector('hamur-timer-value-drawn')?.textContent).toBe(expected)
    root.remove()
    expect([...value.childNodes]).toEqual(original)
  })
})
