import { createRenderer } from '#test-utils'
import { screen, waitFor } from '@mui/internal-test-utils'
import { expect, it, onTestFinished, vi } from 'vitest'
import { Contacts } from '../alphabet-index/fixtures'
import { Basic as Angle } from '../angle-slider/fixtures'
import { Schedule, cell, centre } from '../availability-grid/fixtures'
import { TestCarousel, untilMeasured } from '../carousel/fixtures'
import { Inline } from '../color-picker/fixtures'
import { Basic as Panel } from '../floating-panel/fixtures'
import { Compare } from '../image-compare/fixtures'
import { Cropper, stubPointerCapture } from '../image-cropper/fixtures'
import { Basic as Player, stubVolumeRect } from '../media-player/fixtures'
import { nextFrame, perform } from '../neutral/timing'
import { Basic as Repeater } from '../repeater/fixtures'
import { Week, slot } from '../scheduler/fixtures'
import { Shell } from '../sidebar/fixtures'
import { RangeSlider } from '../slider/fixtures'
import { Basic as Sortable } from '../sortable-list/fixtures'
import { TestSplitter } from '../splitter/fixtures'
import { Page } from '../swipe-actions/fixtures'
import { Picker, hours, option, useLayout } from '../wheel-picker/fixtures'

const { render } = createRenderer()

function fixture(id: string, P: any, manager: any): [any, string] {
  switch (id) {
    case 'alphabet-index':
      return [<Contacts />, 'item-A']
    case 'angle-slider':
      return [<Angle />, 'control']
    case 'availability-grid':
      return [<Schedule />, 'grid']
    case 'carousel':
      return [<TestCarousel rootProps={{ mouseDrag: true }} />, 'slide-0']
    case 'color-picker':
      return [
        <Inline
          parts={['area']}
          partProps={{ area: { style: { display: 'block', width: 200, height: 200 } } }}
        />,
        'area',
      ]
    case 'drawer':
      return [
        <P.Root defaultOpen>
          <P.Viewport>
            <P.Popup aria-label="Settings" data-testid="popup" style={{ height: 400 }}>
              Settings
            </P.Popup>
          </P.Viewport>
        </P.Root>,
        'popup',
      ]
    case 'floating-panel':
      return [<Panel rootProps={{ defaultOpen: true }} />, 'drag-handle']
    case 'image-compare':
      return [<Compare />, 'after']
    case 'image-cropper':
      return [<Cropper viewportProps={{ style: { display: 'block' } }} />, 'area']
    case 'media-player':
      return [<Player />, 'volume-control']
    case 'number-field':
      return [
        <P.Root defaultValue={5}>
          <P.ScrubArea data-testid="area" />
          <P.Input />
        </P.Root>,
        'area',
      ]
    case 'repeater':
      if (customElements.get('hamur-repeater'))
        return [
          <P.Root name="lines" defaultValue={[{ id: 'a' }, { id: 'b' }]}>
            <P.List>
              <template
                dangerouslySetInnerHTML={{
                  __html:
                    '<hamur-repeater-item><hamur-repeater-handle><button>Move</button></hamur-repeater-handle></hamur-repeater-item>',
                }}
              />
            </P.List>
          </P.Root>,
          'list',
        ]
      return [<Repeater />, 'handle-a']
    case 'scheduler':
      return [<Week />, 'grid']
    case 'scroll-area':
      return [
        <P.Root>
          <P.Viewport data-testid="viewport" style={{ scrollSnapType: 'y mandatory' }} />
          <P.Scrollbar keepMounted>
            <P.Thumb data-testid="thumb" />
          </P.Scrollbar>
        </P.Root>,
        'thumb',
      ]
    case 'sidebar':
      return [<Shell />, 'handle']
    case 'slider':
      return [<RangeSlider rootProps={{ defaultValue: [20, 60] }} />, 'control']
    case 'sortable-list':
      return [<Sortable staticOrder="forward" />, 'handle-apples']
    case 'splitter':
      return [<TestSplitter />, 'separator-0']
    case 'swipe-actions':
      return [<Page />, 'row-content']
    case 'toast': {
      function List() {
        return P.useToastManager().toasts.map((toast: any) => (
          <P.Root key={toast.id} toast={toast} data-testid="toast">
            <P.Title />
          </P.Root>
        ))
      }
      return [
        <P.Provider toastManager={manager}>
          <P.Viewport>
            <List />
          </P.Viewport>
        </P.Provider>,
        'toast',
      ]
    }
    case 'wheel-picker':
      return [<Picker minute={null} />, 'hour']
    default:
      throw new Error('Add a drag target for ' + id)
  }
}

export function dragContract(id: string, P: any) {
  if (id === 'wheel-picker') useLayout()
  it(`${id} keeps a drag with its pointer and releases it on interruption`, async () => {
    onTestFinished(stubPointerCapture())
    const manager = id === 'toast' ? P.createToastManager() : null
    const [page, testId] = fixture(id, P, manager)
    await render(page)
    if (manager) await perform(() => manager.add({ title: 'Saved' }))
    if (id === 'image-cropper')
      await waitFor(() => expect(screen.getByTestId('root')).toHaveAttribute('data-ready'))
    if (id === 'media-player') stubVolumeRect()
    if (id === 'carousel') await untilMeasured()
    await nextFrame()
    const timeSlot = (time: string) =>
      document.querySelector<HTMLElement>('hamur-scheduler-slot[start="' + time + '"]') ??
      slot(time)
    const webHandle =
      id === 'repeater' ? document.querySelector<HTMLElement>('hamur-repeater-handle button') : null
    if (id === 'scheduler')
      for (const el of document.querySelectorAll<HTMLElement>('hamur-scheduler-slot'))
        el.style.cssText = 'display:block;width:60px;height:20px'
    const target =
      webHandle ??
      (id === 'availability-grid'
        ? cell(1, '09:30')
        : id === 'scheduler'
          ? timeSlot('2026-11-11T10:00')
          : id === 'wheel-picker'
            ? option(hours(), '09')
            : screen.getByTestId(testId))
    if (id === 'drawer') {
      const hit = vi.spyOn(document, 'elementFromPoint').mockReturnValue(target)
      onTestFinished(() => hit.mockRestore())
    }
    const start = centre(target)
    const end =
      id === 'availability-grid'
        ? centre(cell(2, '10:30'))
        : id === 'scheduler'
          ? centre(timeSlot('2026-11-11T11:00'))
          : {
              clientX: start.clientX + (id === 'drawer' ? 0 : -45),
              clientY: start.clientY + (id === 'swipe-actions' ? 0 : 25),
            }
    const pointer = {
      pointerType: id === 'number-field' ? 'touch' : 'mouse',
      pointerId: 7,
      isPrimary: true,
      button: 0,
      buttons: 1,
    }
    const send = (type: string, coordinates = start, pointerId = 7) =>
      perform(() => {
        target.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            ...pointer,
            ...coordinates,
            pointerId,
            buttons: type === 'pointerup' ? 0 : 1,
          }),
        )
      })
    const active = () =>
      id === 'scroll-area'
        ? screen.getByTestId('viewport').style.scrollSnapType === 'none'
        : Boolean(
            document.querySelector(
              '[data-dragging],[data-resizing],[data-swiping],[data-scrubbing],[data-painting],[data-preview]',
            ),
          )
    const lock = () => [document.body.style.userSelect, document.documentElement.style.userSelect]
    const before = lock()
    expect(active(), 'idle').toBe(false)
    await send('pointerdown')
    await send('pointermove')
    await send('pointermove', end)
    await nextFrame()
    expect(active(), 'started').toBe(true)
    await send('pointerup', end, 8)
    expect(active(), 'foreign release').toBe(true)
    await send(id === 'scroll-area' ? 'lostpointercapture' : 'pointercancel', end)
    await nextFrame()
    expect(active(), 'cancelled').toBe(false)
    await send('pointermove')
    await send('pointerup')
    expect(active(), 'released').toBe(false)
    expect(lock()).toEqual(before)
  })
}
