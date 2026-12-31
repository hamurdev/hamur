import { describe, expect, it, vi } from 'vitest'
import { reset } from '@hamur/ui-utils/warn'
import '../src/week-picker/index'
import '../src/date-picker/index'
import '../src/date-range-picker/index'
import '../src/month-picker/index'
import '../src/month-range-picker/index'
import '../src/year-picker/index'
import '../src/year-range-picker/index'

describe('a picker entry', () => {
  it.each(['prev-button', 'next-button', 'heading', 'grid', 'month-grid', 'year-grid'])(
    'defines hamur-calendar-%s, which its popup renders',
    (part) => {
      expect(customElements.get(`hamur-calendar-${part}`)).toBeDefined()
    },
  )

  it.each([
    { picker: 'year-picker', label: 'Choose year' },
    { picker: 'year-range-picker', label: 'Choose years' },
    { picker: 'week-picker', label: 'Choose week' },
  ])('accepts the calendar name added by $picker', async ({ picker, label }) => {
    const root = document.createElement(`hamur-${picker}`)
    const calendar = document.createElement(`hamur-${picker}-calendar`)
    root.append(calendar)
    reset()
    const warning = vi.spyOn(console, 'warn')
    try {
      document.body.append(root)
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(calendar.getAttribute('aria-label')).toBe(label)
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(warning).not.toHaveBeenCalledWith(expect.stringContaining('has no accessible name'))
    } finally {
      root.remove()
      warning.mockRestore()
      reset()
    }
  })
})
