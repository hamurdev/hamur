import { createSignal, flush } from 'solid-js'
import { render } from '@solidjs/testing-library'
import { stub } from '../../ui-dom/test/camera-capture-fixture'
import { AgentAvatar } from '../src/agent-avatar'
import { CameraCapture } from '../src/camera-capture'
import { Clipboard } from '../src/clipboard'

it('updates synchronous camera children without replacing the status region', async () => {
  const track = Object.assign(new EventTarget(), {
    readyState: 'live',
    getSettings: () => ({}),
    stop: vi.fn(),
  })
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] }
  const devices = Object.assign(new EventTarget(), {
    getUserMedia: async () => stream,
    enumerateDevices: async () => [],
  })
  const restore = [
    stub(navigator, 'mediaDevices', devices),
    stub(HTMLMediaElement.prototype, 'play', async () => {}),
    stub(HTMLMediaElement.prototype, 'srcObject', null),
    stub(HTMLMediaElement.prototype, 'readyState', 2),
    stub(HTMLVideoElement.prototype, 'videoWidth', 640),
    stub(HTMLVideoElement.prototype, 'videoHeight', 480),
    stub(HTMLCanvasElement.prototype, 'getContext', () => ({ drawImage() {} })),
    stub(HTMLCanvasElement.prototype, 'toBlob', (done: BlobCallback) => done(new Blob())),
    stub(URL, 'createObjectURL', () => 'blob:photo'),
    stub(URL, 'revokeObjectURL', () => {}),
  ]
  const actionsRef: { current: CameraCapture.Root.Actions | null } = { current: null }
  try {
    const { container, unmount } = render(() => (
      <CameraCapture.Root actionsRef={actionsRef}>
        {(state) => [state.status, <CameraCapture.Video />]}
      </CameraCapture.Root>
    ))
    try {
      flush()
      const root = container.querySelector('[role="group"]')!
      const status = root.querySelector('[role="status"]')
      expect(status).not.toBeNull()
      const check = (expected: string) => {
        flush()
        expect(root.getAttribute('data-status')).toBe(expected)
        expect(root.firstChild?.textContent).toBe(expected)
        expect(root.lastElementChild).toBe(status)
      }
      check('idle')
      actionsRef.current!.start()
      check('starting')
      await new Promise((resolve) => setTimeout(resolve, 0))
      check('live')
      actionsRef.current!.capture()
      check('captured')
    } finally {
      unmount()
    }
  } finally {
    for (const undo of restore) undo()
  }
})

it('reacts to clipboard disabled changes and keeps its status region', () => {
  const [disabled, setDisabled] = createSignal(false)
  const { container } = render(() => (
    <Clipboard.Root value="hello" disabled={disabled()}>
      {(state) => (state.disabled ? 'Disabled' : 'Copy')}
    </Clipboard.Root>
  ))
  flush()
  const status = container.querySelector('[role="status"]')
  expect(status).not.toBeNull()
  expect(container.textContent).toContain('Copy')
  setDisabled(true)
  flush()
  expect(container.textContent).toContain('Disabled')
  expect(container.querySelector('[role="status"]')).toBe(status)
})

it('reacts to agent avatar state changes and keeps its status region', () => {
  const [state, setState] = createSignal('idle')
  const { container } = render(() => (
    <AgentAvatar.Root state={state()}>{(part) => part.state}</AgentAvatar.Root>
  ))
  flush()
  const status = container.querySelector('[role="status"]')
  expect(status).not.toBeNull()
  expect(container.textContent).toContain('idle')
  setState('working')
  flush()
  expect(container.textContent).toContain('working')
  expect(container.querySelector('[role="status"]')).toBe(status)
})
