// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import {
  handleScrollbarTrackPress,
  listenToScrollbarWheel,
  ScrollAreaViewportController,
} from '../src/scroll-area'

afterEach(() => {
  document.body.innerHTML = ''
  vi.useRealTimers()
})

function viewport() {
  const box = document.createElement('div')
  Object.defineProperties(box, {
    clientWidth: { value: 200 },
    clientHeight: { value: 200 },
    scrollWidth: { value: 1000 },
    scrollHeight: { value: 1000 },
    scrollTop: { value: 0, writable: true },
    scrollLeft: { value: 0, writable: true },
  })
  return box
}

it.each([
  { name: 'vertical', vertical: true, rtl: false },
  { name: 'horizontal', vertical: false, rtl: false },
  { name: 'horizontal RTL', vertical: false, rtl: true },
])('centers a $name thumb between unequal track insets', ({ vertical, rtl }) => {
  const box = viewport()
  const track = document.createElement('div')
  const thumb = document.createElement('div')
  track.dir = rtl ? 'rtl' : 'ltr'
  track.style.padding = '6px 14px 14px 6px'
  thumb.style.margin = '2px 6px 6px 2px'
  track.append(thumb)
  document.body.append(track)
  const size = vertical ? 'offsetHeight' : 'offsetWidth'
  Object.defineProperty(track, size, { value: 200 })
  Object.defineProperty(thumb, size, { value: 40 })
  const rect = track.getBoundingClientRect()
  // The thumb center travels from 28 to 160px relative to the physical top or left.
  handleScrollbarTrackPress(
    { clientX: rect.left + 94, clientY: rect.top + 94 },
    {
      vertical,
      rtl,
      getViewport: () => box,
      getScrollbar: () => track,
      getThumb: () => thumb,
      disableViewportSnap: vi.fn(),
      handleScroll: vi.fn(),
    },
  )
  expect(vertical ? box.scrollTop : box.scrollLeft).toBe(rtl ? -400 : 400)
})

it.each([
  { name: 'pixels', deltaMode: 0, distance: 1 },
  { name: 'lines', deltaMode: 1, distance: 16 },
  { name: 'pages', deltaMode: 2, distance: 200 },
])('scrolls by $name and preserves chaining and zoom', ({ deltaMode, distance }) => {
  const box = viewport()
  const track = document.createElement('div')
  const stop = listenToScrollbarWheel(track, {
    vertical: true,
    rtl: false,
    getViewport: () => box,
    handleScroll: vi.fn(),
  })
  const wheel = (deltaY: number, ctrlKey = false) =>
    track.dispatchEvent(new WheelEvent('wheel', { deltaMode, deltaY, ctrlKey, cancelable: true }))
  expect(wheel(-1)).toBe(true)
  expect(wheel(1, true)).toBe(true)
  expect(box.scrollTop).toBe(0)
  expect(wheel(1)).toBe(false)
  expect(box.scrollTop).toBe(distance)
  stop()
})

function createViewportController(isTouchModality = () => false) {
  const box = viewport()
  const handleScroll = vi.fn()
  const controller = new ScrollAreaViewportController(() => ({
    getViewport: () => box,
    getScrollbarY: () => null,
    getScrollbarX: () => null,
    getThumbY: () => null,
    getThumbX: () => null,
    getCorner: () => null,
    isRtl: () => false,
    getCornerSize: () => ({ width: 0, height: 0 }),
    getOverflowEdgeThreshold: () => ({ xStart: 0, xEnd: 0, yStart: 0, yEnd: 0 }),
    setHasMeasuredScrollbar: vi.fn(),
    updateThumbSize: vi.fn(),
    updateCornerSize: vi.fn(),
    updateHiddenState: vi.fn(),
    updateOverflowEdges: vi.fn(),
    setHovering: vi.fn(),
    handleScroll,
    isTouchModality,
  }))
  return { box, controller, handleScroll }
}

it('expires user interaction even if it did not set off a scroll', () => {
  vi.useFakeTimers()
  const { box, controller, handleScroll } = createViewportController()
  controller.handleUserInteraction()
  vi.advanceTimersByTime(1000)
  box.scrollTop = 100
  controller.handleScrollEvent()
  expect(handleScroll).not.toHaveBeenCalled()
  controller.handleUserInteraction()
  box.scrollTop = 200
  controller.handleScrollEvent()
  expect(handleScroll).toHaveBeenCalledWith({ x: 0, y: 200 })
  controller.dispose()
})

it('does not carry a delayed touch scroll into mouse modality', () => {
  vi.useFakeTimers()
  let touch = true
  const { box, controller, handleScroll } = createViewportController(() => touch)
  box.scrollTop = 100
  controller.handleScrollEvent()
  expect(handleScroll).toHaveBeenCalledWith({ x: 0, y: 100 })

  // A native notification for the same position can arrive after the scrolling flag expired.
  vi.advanceTimersByTime(500)
  controller.handleScrollEvent()
  touch = false
  handleScroll.mockClear()
  box.scrollTop = 200
  controller.handleScrollEvent()
  expect(handleScroll).not.toHaveBeenCalled()

  controller.handleUserInteraction()
  box.scrollTop = 300
  controller.handleScrollEvent()
  expect(handleScroll).toHaveBeenCalledWith({ x: 0, y: 300 })
  controller.dispose()
})
