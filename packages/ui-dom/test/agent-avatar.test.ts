// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AGENT_AVATAR_COLUMNS } from '@hamur/ui-core'
import { loadKernel } from '../../ui-core/test/primitive/kernel'
import { mount } from './primitive/mount'

async function loadAvatar() {
  const k = await loadKernel()
  const kernel = await import('@hamur/ui-core/primitive/index')
  const module = await import('../src/agent-avatar')
  const live = await import('../src/live-status')
  return { ...k, kernel, ...module, LIVE_REGION_MARKER: live.LIVE_REGION_MARKER }
}

let frames: Map<number, FrameRequestCallback>
let nextFrame: number
let visibility: DocumentVisibilityState
let context: Record<string, ReturnType<typeof vi.fn>> & { fillStyle?: unknown }
let box: { width: number; height: number }

function runFrame(now: number) {
  const pending = [...frames.entries()]
  frames.clear()
  for (const [, callback] of pending) callback(now)
}

const originals = new Map<string, PropertyDescriptor | undefined>()

function stubWindow(name: string, value: unknown) {
  const win = document.defaultView as unknown as Record<string, unknown>
  if (!originals.has(name)) {
    originals.set(name, Object.getOwnPropertyDescriptor(win, name))
  }
  Object.defineProperty(win, name, { configurable: true, writable: true, value })
}

function restoreWindow() {
  const win = document.defaultView as unknown as object
  for (const [name, descriptor] of originals) {
    if (descriptor) Object.defineProperty(win, name, descriptor)
    else delete (win as Record<string, unknown>)[name]
  }
  originals.clear()
}

function stubMatchMedia(reduce: boolean) {
  const listeners = new Set<() => void>()
  const list = {
    matches: reduce,
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  }
  stubWindow('matchMedia', () => list)
  return {
    listeners,
    set(next: boolean) {
      list.matches = next
      listeners.forEach((listener) => listener())
    },
  }
}

beforeEach(() => {
  frames = new Map()
  nextFrame = 1
  visibility = 'visible'
  box = { width: 120, height: 80 }
  context = {
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    scale: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    arcTo: vi.fn(),
    closePath: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    arc: vi.fn(),
  }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => context as unknown as CanvasRenderingContext2D,
  )
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => ({ width: box.width, height: box.height }) as DOMRect,
  )
  stubWindow('ResizeObserver', undefined)
  stubWindow('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(nextFrame, callback)
    return nextFrame++
  })
  stubWindow('cancelAnimationFrame', (id: number) => frames.delete(id))
  stubWindow('devicePixelRatio', 1)
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => visibility,
  })
})

afterEach(() => {
  vi.useRealTimers()
  restoreWindow()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
  delete (document as { visibilityState?: unknown }).visibilityState
})

describe('AgentAvatarLoop', () => {
  let s: Awaited<ReturnType<typeof loadAvatar>>
  beforeAll(async () => {
    s = await loadAvatar()
  })

  const leaving: (() => void)[] = []
  afterEach(() => {
    for (const leave of leaving.splice(0)) leave()
  })
  const join = (
    loop: { subscribe(listener: (seconds: number) => void): () => void },
    listener: (seconds: number) => void,
  ) => {
    const leave = loop.subscribe(listener)
    leaving.push(leave)
    return leave
  }

  it('asks for one animation frame however many listeners there are', () => {
    const loop = new s.AgentAvatarLoop(document)
    const a = vi.fn()
    const b = vi.fn()
    join(loop, a)
    join(loop, b)
    expect(frames.size).toBe(1)
    expect(loop.size).toBe(2)
    runFrame(1000)
    runFrame(1016)
    expect(a).toHaveBeenCalledTimes(2)
    expect(b).toHaveBeenCalledTimes(2)
    expect(frames.size).toBe(1)
  })

  it('reports a failed listener without starving the other avatars or losing the next frame', () => {
    const loop = new s.AgentAvatarLoop(document)
    const error = new Error('draw failed')
    const report = vi.fn()
    stubWindow('reportError', report)
    join(loop, () => {
      throw error
    })
    const healthy = vi.fn()
    join(loop, healthy)
    runFrame(1000)
    expect(report).toHaveBeenCalledWith(error)
    expect(healthy).toHaveBeenCalledOnce()
    runFrame(1016)
    expect(healthy).toHaveBeenLastCalledWith(0.016)
    expect(frames.size).toBe(1)
  })

  it('keeps one frame when the last listener replaces itself during a tick', () => {
    const loop = new s.AgentAvatarLoop(document)
    const replacement = vi.fn()
    const leave = join(loop, () => {
      leave()
      join(loop, replacement)
    })
    runFrame(1000)
    expect(frames.size).toBe(1)
    expect(replacement).not.toHaveBeenCalled()
    runFrame(1016)
    expect(replacement).toHaveBeenCalledExactlyOnceWith(0)
  })

  it('does not call an avatar removed by another listener in the same frame', () => {
    const loop = new s.AgentAvatarLoop(document)
    const removed = vi.fn()
    join(loop, () => leave())
    const leave = join(loop, removed)
    runFrame(1000)
    expect(removed).not.toHaveBeenCalled()
  })

  it('cancels a frame even when its request ID is zero', () => {
    nextFrame = 0
    const loop = new s.AgentAvatarLoop(document)
    const leave = join(loop, vi.fn())
    expect(loop.running).toBe(true)
    leave()
    expect(frames.size).toBe(0)
  })

  it('passes the seconds since the last frame, at most 0.1', () => {
    const loop = new s.AgentAvatarLoop(document)
    const listener = vi.fn()
    join(loop, listener)
    runFrame(1000)
    runFrame(1050)
    runFrame(3050)
    expect(listener.mock.calls.map(([seconds]) => seconds)).toEqual([0, 0.05, 0.1])
  })

  it('stops while the document is hidden and runs again when it is visible', () => {
    const loop = new s.AgentAvatarLoop(document)
    const listener = vi.fn()
    join(loop, listener)
    expect(loop.running).toBe(true)
    visibility = 'hidden'
    document.dispatchEvent(new Event('visibilitychange'))
    expect(loop.running).toBe(false)
    expect(frames.size).toBe(0)
    visibility = 'visible'
    document.dispatchEvent(new Event('visibilitychange'))
    expect(loop.running).toBe(true)
    expect(frames.size).toBe(1)
    runFrame(5000)
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('does not start in a hidden document', () => {
    visibility = 'hidden'
    const loop = new s.AgentAvatarLoop(document)
    join(loop, vi.fn())
    expect(loop.running).toBe(false)
    expect(frames.size).toBe(0)
  })

  it('removes its visibilitychange listener when the last listener leaves', () => {
    const add = vi.spyOn(document, 'addEventListener')
    const remove = vi.spyOn(document, 'removeEventListener')
    const loop = new s.AgentAvatarLoop(document)
    const first = join(loop, vi.fn())
    const second = join(loop, vi.fn())
    expect(add.mock.calls.filter(([type]) => type === 'visibilitychange')).toHaveLength(1)
    first()
    expect(remove.mock.calls.filter(([type]) => type === 'visibilitychange')).toHaveLength(0)
    second()
    expect(remove.mock.calls.filter(([type]) => type === 'visibilitychange')).toHaveLength(1)
    expect(loop.running).toBe(false)
    expect(frames.size).toBe(0)
  })

  it('gives the same loop for a document', () => {
    expect(s.getAgentAvatarLoop(document)).toBe(s.getAgentAvatarLoop(document))
    const other = document.implementation.createHTMLDocument('')
    expect(s.getAgentAvatarLoop(other)).not.toBe(s.getAgentAvatarLoop(document))
  })
})

describe('AgentAvatarController', () => {
  let s: Awaited<ReturnType<typeof loadAvatar>>
  beforeAll(async () => {
    s = await loadAvatar()
  })

  const stops: (() => void)[] = []
  afterEach(() => {
    for (const stop of stops.splice(0)) stop()
  })
  const setup = (initial: Partial<ReturnType<typeof defaultParams>> = {}) => {
    const params = { ...defaultParams(), ...initial }
    const canvas = document.createElement('canvas')
    document.body.append(canvas)
    const controller = new s.AgentAvatarController(() => params)
    const stop = controller.attach(canvas)
    stops.push(stop)
    return { params, canvas, controller, stop }
  }
  const defaultParams = () => ({
    state: 'idle',
    motion: 'full' as 'full' | 'calm' | 'still',
    speed: 1,
    seed: 0.5,
    look: { x: 0, y: 0 },
  })

  it('sizes the canvas from its box', () => {
    const { canvas } = setup()
    expect(canvas.width).toBe(120)
    expect(canvas.height).toBe(80)
  })

  it('caps the pixel ratio at 2', () => {
    stubWindow('devicePixelRatio', 3)
    const { canvas } = setup()
    expect(canvas.width).toBe(240)
    expect(canvas.height).toBe(160)
  })

  it('uses a pixel ratio under 2 as it is', () => {
    stubWindow('devicePixelRatio', 1.5)
    const { canvas } = setup()
    expect(canvas.width).toBe(180)
    expect(canvas.height).toBe(120)
  })

  it('samples the state once per paint so timing and pose share one snapshot', () => {
    const read = vi.fn(defaultParams)
    const controller = new s.AgentAvatarController(read)
    const canvas = document.createElement('canvas')
    stops.push(controller.attach(canvas))
    expect(read).toHaveBeenCalledTimes(1)
    controller.invalidate()
    expect(read).toHaveBeenCalledTimes(2)
    runFrame(1000)
    expect(read).toHaveBeenCalledTimes(3)
  })

  it('paints still once and subscribes to nothing', () => {
    const loop = s.getAgentAvatarLoop(document)
    const { controller } = setup({ motion: 'still' })
    expect(context.clearRect).toHaveBeenCalledTimes(1)
    expect(loop.size).toBe(0)
    expect(frames.size).toBe(0)
    controller.invalidate()
    expect(context.clearRect).toHaveBeenCalledTimes(2)
    expect(loop.size).toBe(0)
  })

  it.each(['full', 'calm'] as const)('follows the shared loop in %s', (motion) => {
    const loop = s.getAgentAvatarLoop(document)
    const { stop } = setup({ motion })
    expect(loop.size).toBe(1)
    const before = context.clearRect.mock.calls.length
    runFrame(1000)
    runFrame(1016)
    expect(context.clearRect.mock.calls.length).toBe(before + 2)
    stop()
    expect(loop.size).toBe(0)
  })

  it.each([
    { state: 'error', column: 3, row: 2 },
    { state: 'listening', column: 9, row: 8 },
    { state: 'speaking', column: 7, row: 8 },
    { state: 'thinking', column: 7, row: 7 },
  ])('caps the $state pulse at two Hz at speed 4', ({ state, column, row }) => {
    setup({ state, speed: 4 })
    // The dot radius grows with its brightness. Count rising edges over several cycles.
    const seconds = 3
    const radii: number[] = []
    for (let ms = 0; ms < seconds * 1000; ms += 25) {
      context.arc.mockClear()
      runFrame(ms)
      radii.push(context.arc.mock.calls[row * AGENT_AVATAR_COLUMNS + column][2])
    }
    const middle = (Math.min(...radii) + Math.max(...radii)) / 2
    const rises = radii.filter((radius, i) => i > 0 && radii[i - 1] <= middle && radius > middle)
    expect(rises.length).toBeGreaterThan(0)
    expect(rises.length).toBeLessThanOrEqual(seconds * 2)
  })

  it('repaints when invalidated after a state change', () => {
    const { params, controller } = setup({ motion: 'still' })
    const before = context.clearRect.mock.calls.length
    params.state = 'error'
    controller.invalidate()
    expect(context.clearRect.mock.calls.length).toBe(before + 1)
  })

  it('rereads the theme when resizing a still face without scheduling frames', () => {
    let resize!: () => void
    stubWindow(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resize = callback
        }
        observe() {}
        disconnect() {}
      },
    )
    let color = 'red'
    stubWindow('getComputedStyle', () => ({ getPropertyValue: () => color }))
    setup({ motion: 'still' })
    expect(context.fillStyle).toBe('red')
    color = 'blue'
    box.width += 20
    resize()
    expect(context.fillStyle).toBe('blue')
    expect(frames.size).toBe(0)
  })

  it.each([
    { state: 'done', other: 'error' },
    { state: 'error', other: 'done' },
  ])('only animates a fresh $state after still motion', ({ state, other }) => {
    const { params, controller } = setup({ state, motion: 'still' })
    params.motion = 'full'
    controller.invalidate()
    runFrame(1000)
    runFrame(1016)
    expect(context.translate).toHaveBeenLastCalledWith(60, 40)
    params.state = other
    controller.invalidate()
    params.state = state
    controller.invalidate()
    runFrame(1032)
    expect(context.translate).not.toHaveBeenLastCalledWith(60, 40)
  })

  it('leaves the loop when the motion becomes still and joins it again after', () => {
    const loop = s.getAgentAvatarLoop(document)
    const { params, controller } = setup({ motion: 'full' })
    expect(loop.size).toBe(1)
    params.motion = 'still'
    controller.invalidate()
    expect(loop.size).toBe(0)
    params.motion = 'calm'
    controller.invalidate()
    expect(loop.size).toBe(1)
  })

  it('paints nothing in a box with no size', () => {
    box = { width: 0, height: 0 }
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(0)
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(0)
    setup({ motion: 'still' })
    expect(context.clearRect).not.toHaveBeenCalled()
  })

  it('reads the colour from --agent-avatar-color, then from the CSS color', () => {
    const colors: string[] = []
    Object.defineProperty(context, 'fillStyle', {
      configurable: true,
      get: () => colors[colors.length - 1],
      set: (value: string) => {
        colors.push(value)
      },
    })
    const canvas = document.createElement('canvas')
    document.body.append(canvas)
    const style = { color: 'rgb(1, 2, 3)', custom: '' }
    stubWindow('getComputedStyle', () => ({
      color: style.color,
      getPropertyValue: (name: string) => (name === '--agent-avatar-color' ? style.custom : ''),
    }))
    const params = defaultParams()
    params.motion = 'still'
    new s.AgentAvatarController(() => params).attach(canvas)
    expect(colors[0]).toBe('rgb(1, 2, 3)')
    colors.length = 0
    style.custom = '  rgb(9, 8, 7) '
    const second = new s.AgentAvatarController(() => params)
    second.attach(canvas)
    expect(colors[0]).toBe('rgb(9, 8, 7)')
  })
})

describe('agentAvatarPrimitive', () => {
  let s: Awaited<ReturnType<typeof loadAvatar>>
  const unmounts: (() => void)[] = []
  beforeAll(async () => {
    s = await loadAvatar()
  })
  afterEach(() => {
    for (const unmount of unmounts.splice(0)) unmount()
  })

  const current = new WeakMap<object, Record<string, unknown>>()
  const create = (options: Record<string, unknown> = {}) => {
    const all = { state: 'idle', ...options }
    const instance = s.kernel.createInstance(s.agentAvatarPrimitive, {
      host: s.testHost.host(),
      options: all,
    })
    current.set(instance, all)
    return instance
  }
  const change = (instance: ReturnType<typeof create>, patch: Record<string, unknown>) => {
    const all = { ...current.get(instance), ...patch }
    current.set(instance, all)
    instance.update(all as never)
    instance.settle()
  }
  const part = (...args: Parameters<typeof mount>) => {
    const mounted = mount(...args)
    unmounts.push(mounted.unmount)
    return mounted
  }
  const parts = (instance: ReturnType<typeof create>) => ({
    root: part(instance, 'root', { tag: 'div' }).element,
    face: part(instance, 'face', { tag: 'canvas' }).element,
    status: part(instance, 'status', { tag: 'div' }).element,
  })

  it('resolves gaze changes without reading the look object on every frame', () => {
    stubMatchMedia(false)
    const x = vi.fn(() => 0.5)
    const gaze = () => ({
      get x() {
        return x()
      },
    })
    const instance = create({ look: gaze() })
    parts(instance)
    expect(x).toHaveBeenCalled()
    x.mockClear()
    runFrame(1000)
    runFrame(1016)
    expect(x).not.toHaveBeenCalled()
    change(instance, { look: gaze() })
    expect(x).toHaveBeenCalled()
  })

  it('sets the attributes of the Root', () => {
    stubMatchMedia(false)
    const { root, face } = parts(create({ name: 'Researcher', state: 'thinking' }))
    expect(root.getAttribute('role')).toBe('img')
    expect(root.getAttribute('aria-label')).toBe('Researcher is thinking')
    expect(root.getAttribute('data-state')).toBe('thinking')
    expect(root.getAttribute('data-motion')).toBe('full')
    expect(root.hasAttribute('data-decorative')).toBe(false)
    expect(face.getAttribute('aria-hidden')).toBe('true')
    expect(face.hasAttribute('role')).toBe(false)
  })

  it.each([
    { props: { 'aria-label': '' }, label: 'Waiting for Ada', id: null },
    { props: { 'aria-labelledby': '  ' }, label: 'Waiting for Ada', id: null },
    { props: { 'aria-label': '  ', 'aria-labelledby': 'title' }, label: null, id: 'title' },
    {
      props: { 'aria-label': ' Assistant ', 'aria-labelledby': '' },
      label: ' Assistant ',
      id: null,
    },
  ])('resolves the Root name for $props', ({ props, label, id }) => {
    stubMatchMedia(false)
    const instance = create({ name: 'Ada', labels: { idle: 'Waiting for {name}' } })
    const { element } = part(instance, 'root', { tag: 'div', props })
    expect(element.getAttribute('aria-label')).toBe(label)
    expect(element.getAttribute('aria-labelledby')).toBe(id)
  })

  it('names the Root from the labels', () => {
    stubMatchMedia(false)
    const { root } = parts(
      create({ state: 'reviewing', labels: { name: 'Helper', reviewing: '{name} is reviewing' } }),
    )
    expect(root.getAttribute('aria-label')).toBe('Helper is reviewing')
  })

  it('has no role, no name and aria-hidden when decorative, and a hidden status region', () => {
    stubMatchMedia(false)
    const { root, status } = parts(create({ decorative: true, name: 'Researcher' }))
    expect(root.hasAttribute('role')).toBe(false)
    expect(root.hasAttribute('aria-label')).toBe(false)
    expect(root.getAttribute('aria-hidden')).toBe('true')
    expect(root.hasAttribute('data-decorative')).toBe(true)
    expect(status.hasAttribute('role')).toBe(false)
    expect(status.hasAttribute('aria-live')).toBe(false)
    expect(status.getAttribute('aria-hidden')).toBe('true')
    expect(status.hasAttribute('hidden')).toBe(true)
    expect(document.querySelector('[role="status"]')).toBeNull()
  })

  it('keeps the exported decorative attribute in sync on the Root and Face', () => {
    stubMatchMedia(false)
    const instance = create()
    const { root, face } = parts(instance)
    expect(face.hasAttribute('data-decorative')).toBe(false)
    change(instance, { decorative: true })
    expect(root.hasAttribute('data-decorative')).toBe(true)
    expect(face.hasAttribute('data-decorative')).toBe(true)
    change(instance, { decorative: false })
    expect(face.hasAttribute('data-decorative')).toBe(false)
  })

  it('makes the status region a polite, atomic live region', () => {
    stubMatchMedia(false)
    const { status } = parts(create())
    expect(status.getAttribute('role')).toBe('status')
    expect(status.getAttribute('aria-live')).toBe('polite')
    expect(status.getAttribute('aria-atomic')).toBe('true')
    expect(status.hasAttribute('hidden')).toBe(false)
    expect(status.textContent).toBe('')
  })

  it('follows the reduced motion setting live in auto', () => {
    const media = stubMatchMedia(false)
    const { root } = parts(create())
    expect(root.getAttribute('data-motion')).toBe('full')
    media.set(true)
    expect(root.getAttribute('data-motion')).toBe('calm')
    media.set(false)
    expect(root.getAttribute('data-motion')).toBe('full')
  })

  it('starts calm when the setting is already on', () => {
    stubMatchMedia(true)
    expect(parts(create()).root.getAttribute('data-motion')).toBe('calm')
  })

  it('ignores the setting for an explicit motion, and speed 0 is still', () => {
    const media = stubMatchMedia(true)
    const explicit = parts(create({ motion: 'full' })).root
    expect(explicit.getAttribute('data-motion')).toBe('full')
    media.set(false)
    expect(explicit.getAttribute('data-motion')).toBe('full')
    document.body.innerHTML = ''
    expect(parts(create({ speed: 0 })).root.getAttribute('data-motion')).toBe('still')
  })

  it('stops listening to the media query when the Root is unbound', () => {
    const media = stubMatchMedia(false)
    const instance = create()
    const mounted = part(instance, 'root', { tag: 'div' })
    expect(media.listeners.size).toBe(1)
    mounted.unmount()
    expect(media.listeners.size).toBe(0)
  })

  it('draws on the Face and repaints on a change of state', () => {
    stubMatchMedia(false)
    const instance = create({ motion: 'still' })
    parts(instance)
    const before = context.clearRect.mock.calls.length
    expect(before).toBeGreaterThan(0)
    change(instance, { state: 'error' })
    expect(context.clearRect.mock.calls.length).toBeGreaterThan(before)
  })

  describe('announcements', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      stubMatchMedia(false)
    })

    const setup = (options: Record<string, unknown> = {}) => {
      const instance = create(options)
      const { status } = parts(instance)
      return { instance, status }
    }

    it('says nothing for the first state', () => {
      const { status } = setup({ state: 'thinking' })
      vi.advanceTimersByTime(5000)
      expect(status.textContent).toBe('')
    })

    it('says a new state once it has held for the delay', () => {
      const { instance, status } = setup({ name: 'Ada' })
      change(instance, { state: 'thinking' })
      vi.advanceTimersByTime(999)
      expect(status.textContent).toBe('')
      vi.advanceTimersByTime(1)
      expect(status.textContent).toBe('Ada is thinking')
    })

    it.each([
      { state: 'error', label: '', text: 'Ada had an error', delay: 0 },
      { state: 'error', label: '  ', text: 'Ada had an error', delay: 0 },
      { state: 'reviewing', label: '', text: 'Ada, reviewing', delay: 1000 },
      { state: 'reviewing', label: '  ', text: 'Ada, reviewing', delay: 1000 },
    ])(
      'names and announces $state with a blank label "$label"',
      ({ state, label, text, delay }) => {
        const instance = create({ name: 'Ada', labels: { [state]: label } })
        const { root, status } = parts(instance)
        change(instance, { state })
        expect(root.getAttribute('aria-label')).toBe(text)
        if (delay > 0) {
          expect(status.textContent).toBe('')
          vi.advanceTimersByTime(delay)
        }
        expect(status.textContent).toBe(text)
      },
    )

    it('uses announceDelay', () => {
      const { instance, status } = setup({ announceDelay: 200 })
      change(instance, { state: 'working' })
      vi.advanceTimersByTime(199)
      expect(status.textContent).toBe('')
      vi.advanceTimersByTime(1)
      expect(status.textContent).toBe('Agent is working')
    })

    it('says nothing for a change and its undo inside the delay', () => {
      const { instance, status } = setup()
      change(instance, { state: 'thinking' })
      vi.advanceTimersByTime(1000)
      expect(status.textContent).toBe('Agent is thinking')
      status.textContent = ''
      change(instance, { state: 'working' })
      vi.advanceTimersByTime(400)
      change(instance, { state: 'thinking' })
      vi.advanceTimersByTime(5000)
      expect(status.textContent).toBe('')
    })

    it.each([
      { state: 'done', text: 'Agent is done' },
      { state: 'error', text: 'Agent had an error' },
    ])('says $state at once', ({ state, text }) => {
      const { instance, status } = setup({ state: 'working' })
      change(instance, { state })
      expect(status.textContent).toBe(text)
    })

    it('says nothing when announce is false', () => {
      const { instance, status } = setup({ announce: false })
      change(instance, { state: 'error' })
      vi.advanceTimersByTime(5000)
      expect(status.textContent).toBe('')
    })

    it('says nothing when decorative', () => {
      const { instance, status } = setup({ decorative: true })
      change(instance, { state: 'error' })
      vi.advanceTimersByTime(5000)
      expect(status.textContent).toBe('')
    })

    it.each([
      { name: 'announcements are disabled', off: { announce: false }, on: { announce: true } },
      { name: 'the avatar is decorative', off: { decorative: true }, on: { decorative: false } },
    ])('forgets the previous status when $name', ({ off, on }) => {
      const { instance, status } = setup()
      change(instance, { state: 'error' })
      expect(status.textContent).toBe('Agent had an error')

      change(instance, { state: 'working', ...off })
      expect(status.textContent).toBe('')
      change(instance, on)
      vi.advanceTimersByTime(5000)
      expect(status.textContent).toBe('')

      change(instance, { state: 'error' })
      expect(status.textContent).toBe('Agent had an error')
    })

    it('writes the same text twice with the marker', () => {
      const { instance, status } = setup({ labels: { error: 'Finished', done: 'Finished' } })
      change(instance, { state: 'error' })
      expect(status.textContent).toBe('Finished')
      change(instance, { state: 'done' })
      expect(status.textContent).toBe(`Finished${s.LIVE_REGION_MARKER}`)
    })
  })
})
