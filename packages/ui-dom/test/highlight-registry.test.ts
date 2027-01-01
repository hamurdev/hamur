import { describe, expect, it } from 'vitest'
import { createTextHighlight } from '../src/highlight-registry'

class FakeHighlight extends Set<AbstractRange> {
  priority = 0
}
const createWindow = () => {
  const highlights = new Map<string, FakeHighlight>()
  return { win: { CSS: { highlights }, Highlight: FakeHighlight } as unknown as Window, highlights }
}
const range = (name: string) => ({ name }) as unknown as AbstractRange

describe('createTextHighlight', () => {
  it('shares one highlight per name and removes only its own ranges', () => {
    const { win, highlights } = createWindow()
    const [a, b, c] = ['a', 'b', 'c'].map(range)
    const first = createTextHighlight(win, 'find')
    const second = createTextHighlight(win, 'find')
    first.set([a, b])
    second.set([c])
    expect(highlights.size).toBe(1)
    expect([...highlights.get('find')!]).toEqual([a, b, c])
    first.set([b])
    expect([...highlights.get('find')!]).toEqual([b, c])
    first.dispose()
    first.dispose()
    expect([...highlights.get('find')!]).toEqual([c])
    second.dispose()
    expect(highlights.has('find')).toBe(false)
  })

  it('keeps a shared range until its final owner disposes', () => {
    const { win, highlights } = createWindow()
    const shared = range('shared')
    const first = createTextHighlight(win, 'find')
    const second = createTextHighlight(win, 'find')
    first.set([shared, shared])
    second.set([shared])
    second.set([shared])
    const highlight = highlights.get('find')!
    first.dispose()
    first.dispose()
    expect(highlight.has(shared)).toBe(true)
    second.set([shared])
    expect(highlight.has(shared)).toBe(true)
    second.dispose()
    expect(highlight.size).toBe(0)
    expect(highlights.has('find')).toBe(false)
  })

  it('preserves overlapping ranges through replacement, clearing and reacquisition', () => {
    const { win, highlights } = createWindow()
    const shared = range('shared')
    const original = range('original')
    const replacement = range('replacement')
    const first = createTextHighlight(win, 'find')
    const second = createTextHighlight(win, 'find')
    first.set([shared, original])
    second.set([shared])
    const highlight = highlights.get('find')!
    first.set([replacement])
    expect([...highlight]).toEqual([shared, replacement])
    first.set([shared, replacement])
    second.set([])
    second.set([])
    expect([...highlight]).toEqual([shared, replacement])
    first.set([replacement])
    expect([...highlight]).toEqual([replacement])
    first.set([])
    expect(highlight.size).toBe(0)
    first.dispose()
    second.dispose()
    expect(highlights.has('find')).toBe(false)
  })

  it('preserves existing application ranges when overlapping owners clear and dispose', () => {
    const { win, highlights } = createWindow()
    const existing = range('app')
    const inserted = range('inserted')
    const app = new FakeHighlight([existing])
    highlights.set('find', app)
    const first = createTextHighlight(win, 'find')
    const second = createTextHighlight(win, 'find')
    first.set([existing, inserted])
    second.set([existing, inserted])
    first.set([])
    expect([...app]).toEqual([existing, inserted])
    second.set([])
    expect([...app]).toEqual([existing])
    first.set([existing, inserted])
    second.set([existing, inserted])
    first.dispose()
    expect([...app]).toEqual([existing, inserted])
    second.dispose()
    expect(highlights.get('find')).toBe(app)
    expect([...app]).toEqual([existing])
  })

  it('preserves an application range added before an owner acquires it', () => {
    const { win, highlights } = createWindow()
    const marks = createTextHighlight(win, 'find')
    const existing = range('app')
    const highlight = highlights.get('find')!
    highlight.add(existing)
    marks.set([existing])
    marks.dispose()
    expect(highlights.get('find')).toBe(highlight)
    expect(highlight.has(existing)).toBe(true)
  })

  it.each(['same', 'second'])('restores a removed application range for the %s owner', (owner) => {
    const { win, highlights } = createWindow()
    const existing = range('app')
    const app = new FakeHighlight([existing])
    highlights.set('find', app)
    const first = createTextHighlight(win, 'find')
    const second = createTextHighlight(win, 'find')
    first.set([existing])
    app.delete(existing)
    const next = owner === 'same' ? first : second
    next.set([existing])
    expect(app.has(existing)).toBe(true)
    const other = owner === 'same' ? second : first
    other.dispose()
    expect(app.has(existing)).toBe(true)
    next.dispose()
    expect(app.has(existing)).toBe(false)
    expect(highlights.get('find')).toBe(app)
  })

  it('leaves a replacement highlight alone when the original owner disposes', () => {
    const { win, highlights } = createWindow()
    const first = createTextHighlight(win, 'find')
    const shared = range('shared')
    first.set([shared])
    const replacement = new FakeHighlight()
    highlights.set('find', replacement)
    const second = createTextHighlight(win, 'find')
    second.set([shared])
    first.dispose()
    expect(highlights.get('find')).toBe(replacement)
    expect(replacement.has(shared)).toBe(true)
    second.dispose()
    expect(replacement.size).toBe(0)
    expect(highlights.get('find')).toBe(replacement)
  })

  it('marks nothing after it is disposed, and starts again under the name', () => {
    const { win, highlights } = createWindow()
    const first = createTextHighlight(win, 'find')
    first.dispose()
    first.set([range('a')])
    expect(highlights.has('find')).toBe(false)
    createTextHighlight(win, 'find').set([range('b')])
    expect(highlights.get('find')!.size).toBe(1)
  })

  it('gives the highlight its priority', () => {
    const { win, highlights } = createWindow()
    createTextHighlight(win, 'find')
    createTextHighlight(win, 'find-current', 1)
    expect(highlights.get('find')!.priority).toBe(0)
    expect(highlights.get('find-current')!.priority).toBe(1)
  })

  it('leaves the highlight it made while the app marks with it', () => {
    const { win, highlights } = createWindow()
    const marks = createTextHighlight(win, 'find')
    marks.set([range('a')])
    const own = range('app')
    highlights.get('find')!.add(own)
    marks.dispose()
    expect([...highlights.get('find')!]).toEqual([own])
  })

  it("adds to the app's own highlight and leaves it", () => {
    const { win, highlights } = createWindow()
    const own = new FakeHighlight([range('app')])
    highlights.set('find', own)
    const marks = createTextHighlight(win, 'find', 3)
    marks.set([range('a')])
    expect(highlights.get('find')).toBe(own)
    expect(own.size).toBe(2)
    expect(own.priority).toBe(0)
    marks.dispose()
    expect(highlights.get('find')).toBe(own)
    expect(own.size).toBe(1)
  })

  it('does nothing without the API', () => {
    const marks = createTextHighlight({} as Window, 'find')
    expect(() => {
      marks.set([range('a')])
      marks.dispose()
    }).not.toThrow()
  })
})
