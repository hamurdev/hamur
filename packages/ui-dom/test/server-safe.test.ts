import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Every module is imported with no `window`, `document` or `navigator`, as on a server.
const modules = import.meta.glob('../src/**/*.ts')

describe('dom modules import in Node without a DOM', () => {
  it('has no DOM globals', () => {
    expect(typeof window).toBe('undefined')
    expect(typeof document).toBe('undefined')
  })

  it('keeps framework client boundaries out of shared DOM modules', () => {
    const boundaries = Object.keys(modules).filter((path) =>
      /^\s*['"]use client['"]/.test(readFileSync(new URL(path, import.meta.url), 'utf8')),
    )
    expect(boundaries).toEqual([])
  })

  it('finds the modules', () => {
    expect(Object.keys(modules).length).toBeGreaterThan(50)
  })

  it.each(Object.entries(modules).map(([path, load]) => ({ path, load })))(
    '$path',
    async ({ load }) => {
      await expect(load()).resolves.toBeDefined()
    },
  )
})
