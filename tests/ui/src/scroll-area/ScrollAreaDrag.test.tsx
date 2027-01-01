import { describe, expect, it, vi } from 'vitest'
import { ScrollArea } from '@base-ui/react/scroll-area'
import { createRenderer } from '#test-utils'
import { fireEvent, screen } from '@mui/internal-test-utils'

describe('Scroll Area dragging', () => {
  const { render } = createRenderer()

  it('releases the captured thumb and restores snap when unmounted', async () => {
    const { unmount } = await render(
      <ScrollArea.Root>
        <ScrollArea.Viewport data-testid="viewport" />
        <ScrollArea.Scrollbar keepMounted>
          <ScrollArea.Thumb data-testid="thumb" />
        </ScrollArea.Scrollbar>
      </ScrollArea.Root>,
    )
    const thumb = screen.getByTestId('thumb')
    const viewport = screen.getByTestId('viewport')
    viewport.style.setProperty('scroll-snap-type', 'y mandatory', 'important')
    thumb.setPointerCapture = vi.fn()
    thumb.hasPointerCapture = () => true
    thumb.releasePointerCapture = vi.fn()
    await fireEvent.pointerDown(thumb, { button: 0, pointerId: 7 })
    expect(viewport.style.scrollSnapType).toBe('none')
    await unmount()
    expect(viewport.style.scrollSnapType).toBe('y mandatory')
    expect(viewport.style.getPropertyPriority('scroll-snap-type')).toBe('important')
    expect(thumb.releasePointerCapture).toHaveBeenCalledWith(7)
  })

  it('ignores a second pointer on the track while the thumb holds capture', async () => {
    await render(
      <ScrollArea.Root>
        <ScrollArea.Viewport data-testid="viewport" style={{ scrollSnapType: 'y mandatory' }} />
        <ScrollArea.Scrollbar keepMounted data-testid="track">
          <ScrollArea.Thumb data-testid="thumb" />
        </ScrollArea.Scrollbar>
      </ScrollArea.Root>,
    )
    const thumb = screen.getByTestId('thumb')
    const track = screen.getByTestId('track')
    const viewport = screen.getByTestId('viewport')
    Object.defineProperties(viewport, {
      clientHeight: { value: 100 },
      scrollHeight: { value: 500 },
      scrollTop: { value: 0, writable: true },
    })
    Object.defineProperty(track, 'offsetHeight', { value: 100 })
    Object.defineProperty(thumb, 'offsetHeight', { value: 20 })
    thumb.setPointerCapture = vi.fn()
    thumb.hasPointerCapture = (id) => id === 7
    thumb.releasePointerCapture = vi.fn()
    const press = { button: 0, pointerId: 8, clientY: track.getBoundingClientRect().top + 50 }

    await fireEvent.pointerDown(thumb, { button: 0, pointerId: 7 })
    expect(viewport.style.scrollSnapType).toBe('none')
    await fireEvent.pointerDown(track, press)
    expect(viewport.scrollTop).toBe(0)
    await fireEvent.pointerCancel(track, { pointerId: 8 })
    expect(viewport.style.scrollSnapType).toBe('none')
    await fireEvent.pointerUp(thumb, { pointerId: 7 })
    expect(viewport.style.scrollSnapType).toBe('y mandatory')

    await fireEvent.pointerDown(track, press)
    expect(viewport.scrollTop).toBeGreaterThan(0)
    await fireEvent.pointerCancel(track, { pointerId: 8 })
  })

  it('resets the overflow state while the viewport has no dimensions', async () => {
    await render(
      <ScrollArea.Root>
        <ScrollArea.Viewport data-testid="viewport" />
      </ScrollArea.Root>,
    )
    const viewport = screen.getByTestId('viewport')
    let size = 200
    Object.defineProperties(viewport, {
      clientHeight: { get: () => size },
      clientWidth: { get: () => size },
      scrollHeight: { get: () => size * 5 },
      scrollWidth: { get: () => size },
    })
    await fireEvent.scroll(viewport)
    expect(viewport.tabIndex).toBe(0)
    expect(viewport.hasAttribute('data-overflow-y-end')).toBe(true)
    size = 0
    await fireEvent.scroll(viewport)
    expect(viewport.tabIndex).toBe(-1)
    expect(viewport.hasAttribute('data-has-overflow-y')).toBe(false)
    expect(viewport.hasAttribute('data-overflow-y-end')).toBe(false)
    expect(viewport.style.getPropertyValue('--scroll-area-overflow-y-end')).toBe('0px')
    size = 200
    await fireEvent.scroll(viewport)
    expect(viewport.tabIndex).toBe(0)
    expect(viewport.style.getPropertyValue('--scroll-area-overflow-y-end')).toBe('800px')
  })

  it('restores snap when the thumb loses capture during a drag', async () => {
    await render(
      <ScrollArea.Root>
        <ScrollArea.Viewport data-testid="viewport" style={{ scrollSnapType: 'y mandatory' }} />
        <ScrollArea.Scrollbar keepMounted>
          <ScrollArea.Thumb data-testid="thumb" />
        </ScrollArea.Scrollbar>
      </ScrollArea.Root>,
    )
    const thumb = screen.getByTestId('thumb')
    const viewport = screen.getByTestId('viewport')
    thumb.setPointerCapture = vi.fn()
    thumb.hasPointerCapture = () => false
    await fireEvent.pointerDown(thumb, { button: 0, pointerId: 7 })
    expect(viewport.style.scrollSnapType).toBe('none')
    await fireEvent(thumb, new PointerEvent('lostpointercapture', { pointerId: 7, bubbles: true }))
    expect(viewport.style.scrollSnapType).toBe('y mandatory')
  })
})
