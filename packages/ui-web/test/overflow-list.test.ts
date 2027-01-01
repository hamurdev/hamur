import { afterEach, expect, it, vi } from 'vitest'
import '../src/overflow-list/index'

afterEach(() => {
  document.body.replaceChildren()
})

it('reserves space for the trigger until focus and the expanded popup both leave', async () => {
  const row = document.createElement('hamur-overflow-list')
  row.style.cssText = 'display:flex;gap:4px;width:245px'
  row.innerHTML =
    '<hamur-overflow-list-item style="flex:none;width:50px">Item</hamur-overflow-list-item>'.repeat(
      5,
    ) +
    '<hamur-overflow-list-indicator style="flex:none;width:30px"><button>+</button></hamur-overflow-list-indicator>'
  const indicator = row.lastElementChild as HTMLElement
  const trigger = indicator.querySelector('button')!
  const after = document.createElement('button')
  document.body.append(row, after)
  await vi.waitFor(() => expect(indicator.getAttribute('data-hidden-count')).toBe('2'))
  trigger.focus()
  expect(document.activeElement).toBe(trigger)
  trigger.setAttribute('aria-expanded', 'true')
  row.style.width = '266px'
  await vi.waitFor(() => expect(indicator.getAttribute('data-hidden-count')).toBe('1'))
  expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth)
  after.focus()
  await new Promise((resolve) => requestAnimationFrame(resolve))
  expect(indicator.hidden).toBe(false)
  trigger.removeAttribute('aria-expanded')
  await vi.waitFor(() => expect(indicator.hidden).toBe(true))
  expect(row.querySelectorAll('hamur-overflow-list-item[hidden]')).toHaveLength(0)
})
