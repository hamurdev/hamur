import { describe, expect, it } from 'vitest'
import { REASONS, getPopconfirmCancelWarning, getPopconfirmNameWarning } from '../src/index'

describe('REASONS.confirmPress', () => {
  it('is confirm-press', () => {
    expect(REASONS.confirmPress).toBe('confirm-press')
  })

  it('keeps cancel-press', () => {
    expect(REASONS.cancelPress).toBe('cancel-press')
  })
})

describe('the Popconfirm warnings', () => {
  it('start with Base UI: and name the Cancel the Popup lacks and what to do', () => {
    const message = getPopconfirmCancelWarning()

    expect(message.startsWith('Base UI: ')).toBe(true)
    expect(message).toContain('Cancel')
    expect(message).toMatch(/touch screen reader users cannot close it/)
  })

  it('start with Base UI: and name the Title and the labels that name the Popup', () => {
    const message = getPopconfirmNameWarning()

    expect(message.startsWith('Base UI: ')).toBe(true)
    expect(message).toContain('Title')
    expect(message).toMatch(/aria-label/)
  })

  it('return the same text each time and differ from each other', () => {
    expect(getPopconfirmCancelWarning()).toBe(getPopconfirmCancelWarning())
    expect(getPopconfirmNameWarning()).toBe(getPopconfirmNameWarning())
    expect(getPopconfirmCancelWarning()).not.toBe(getPopconfirmNameWarning())
  })
})
