import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { loadKernel } from './kernel'

async function load() {
  const k = await loadKernel()
  const module = await import('../../src/switch')
  return { ...k, switchPrimitive: module.switchPrimitive }
}

function deferred() {
  let resolve!: () => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<void>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, resolve, reject }
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('switchPrimitive: checkedChangeAction', () => {
  let s: Awaited<ReturnType<typeof load>>
  beforeAll(async () => {
    s = await load()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const create = (options: Record<string, unknown> = {}) =>
    s.kernel.createInstance(s.switchPrimitive, { host: s.testHost.host(), options })

  it('shows the requested value with data-pending until the promise resolves, then commits it', async () => {
    const run = deferred()
    const instance = create({ checkedChangeAction: () => run.promise })
    const root = s.testHost.render(instance, 'root')
    const thumb = s.testHost.render(instance, 'thumb')
    expect(root.result.attrs['data-pending']).toBe(undefined)
    instance.api.toggle()
    expect(root.result.attrs['aria-checked']).toBe('true')
    expect(root.result.attrs['data-pending']).toBe('')
    expect(thumb.result.attrs['data-pending']).toBe('')
    expect(root.result.state).toMatchObject({ checked: true, pending: true })
    run.resolve()
    await flush()
    expect(root.result.attrs['data-pending']).toBe(undefined)
    expect(thumb.result.attrs['data-pending']).toBe(undefined)
    expect(root.result.attrs['aria-checked']).toBe('true')
    expect(instance.state.checked).toBe(true)
  })

  it('consumes a lazy thenable once per change', async () => {
    const write = vi.fn((resolve: () => void) => resolve())
    // oxlint-disable-next-line unicorn/no-thenable -- the thenable is what the test hands the component
    const lazy = { then: write }
    const instance = create({ checkedChangeAction: () => lazy })
    instance.api.toggle()
    await flush()
    expect(write).toHaveBeenCalledTimes(1)
    expect(instance.state.checked).toBe(true)
    expect(instance.state.pending).toBe(false)
  })

  it('passes the details onCheckedChange received, with a signal', () => {
    const onCheckedChange = vi.fn()
    const checkedChangeAction = vi.fn()
    create({ onCheckedChange, checkedChangeAction }).api.toggle()
    const details = checkedChangeAction.mock.calls[0][1]
    expect(details).toBe(onCheckedChange.mock.calls[0][1])
    expect(details.signal).toBeInstanceOf(AbortSignal)
    expect(details.signal.aborted).toBe(false)
  })

  it('keeps cancellation live when the change callback freezes the details', async () => {
    const run = deferred()
    const onCheckedChange = vi.fn((_, details) => Object.freeze(details))
    const checkedChangeAction = vi.fn((_, _details) => run.promise)
    const onActionError = vi.fn()
    const instance = create({ onCheckedChange, checkedChangeAction, onActionError })
    instance.as('agent').toggle()
    const original = onCheckedChange.mock.calls[0][1]
    const details = checkedChangeAction.mock.calls[0][1]
    expect(original).not.toHaveProperty('signal')
    expect(details.signal).toBeInstanceOf(AbortSignal)
    expect(details.event).toBe(original.event)
    expect(details.source).toBe('agent')
    expect(details.isCanceled).toBe(false)
    original.cancel()
    expect(details.isCanceled).toBe(true)
    details.allowPropagation()
    expect(original.isPropagationAllowed).toBe(true)

    run.reject(new Error('offline'))
    await flush()
    expect(onActionError.mock.calls[0][1]).toBe(details)
    expect(instance.state.checked).toBe(false)
  })

  it('commits a sync action at once and never sets pending', () => {
    const instance = create({ checkedChangeAction: () => 'done' })
    const root = s.testHost.render(instance, 'root')
    const seen: unknown[] = []
    instance.watch((tracker) => {
      seen.push(instance.view(tracker).state.pending)
    })
    instance.api.toggle()
    expect(root.result.attrs['aria-checked']).toBe('true')
    expect(seen).toEqual([false])
  })

  it('rolls back on a rejection, keeps actionError and calls onActionError', async () => {
    const run = deferred()
    const error = new Error('offline')
    const onActionError = vi.fn()
    const report = vi.fn()
    vi.stubGlobal('reportError', report)
    const instance = create({ checkedChangeAction: () => run.promise, onActionError })
    const root = s.testHost.render(instance, 'root')
    instance.api.toggle()
    expect(root.result.attrs['aria-checked']).toBe('true')
    run.reject(error)
    await flush()
    expect(root.result.attrs['aria-checked']).toBe('false')
    expect(root.result.attrs['data-pending']).toBe(undefined)
    expect(root.result.state).toMatchObject({ checked: false, actionError: error })
    expect(onActionError).toHaveBeenCalledWith(error, expect.objectContaining({ reason: 'none' }))
    expect(report).not.toHaveBeenCalled()
  })

  it('reports a failure with reportError without onActionError, and a throw is one too', () => {
    const error = new Error('thrown')
    const report = vi.fn()
    vi.stubGlobal('reportError', report)
    const instance = create({
      checkedChangeAction: () => {
        throw error
      },
    })
    instance.api.toggle()
    expect(instance.state.checked).toBe(false)
    expect(instance.state.actionError).toBe(error)
    expect(report).toHaveBeenCalledWith(error)
  })

  it('clears actionError when the next change starts', async () => {
    vi.stubGlobal('reportError', vi.fn())
    const instance = create({ checkedChangeAction: () => Promise.reject(new Error('no')) })
    instance.api.toggle()
    await flush()
    expect(instance.state.actionError).toBeInstanceOf(Error)
    instance.api.toggle()
    expect(instance.state.actionError).toBe(undefined)
  })

  it('queues a change made while one runs, and a third replaces the waiting one', async () => {
    const runs = [deferred(), deferred(), deferred()]
    const calls: boolean[] = []
    let index = 0
    const instance = create({
      checkedChangeAction: (value: boolean) => {
        calls.push(value)
        return runs[index++].promise
      },
    })
    instance.api.toggle()
    instance.api.toggle()
    instance.api.toggle()
    expect(calls).toEqual([true])
    expect(instance.state.checked).toBe(true)
    expect(instance.state.pending).toBe(true)
    runs[0].resolve()
    await flush()
    expect(calls).toEqual([true, true])
    expect(instance.state.pending).toBe(true)
    runs[1].resolve()
    await flush()
    expect(calls).toEqual([true, true])
    expect(instance.state.pending).toBe(false)
    expect(instance.state.checked).toBe(true)
  })

  it('drops the waiting run when the running one fails', async () => {
    vi.stubGlobal('reportError', vi.fn())
    const first = deferred()
    const calls: boolean[] = []
    const instance = create({
      checkedChangeAction: (value: boolean) => {
        calls.push(value)
        return first.promise
      },
    })
    instance.api.toggle()
    instance.api.toggle()
    expect(instance.state.checked).toBe(false)
    expect(instance.state.pending).toBe(true)
    first.reject(new Error('no'))
    await flush()
    expect(calls).toEqual([true])
    expect(instance.state.pending).toBe(false)
    expect(instance.state.checked).toBe(false)
  })

  it('runs nothing when onCheckedChange cancels', () => {
    const checkedChangeAction = vi.fn()
    const instance = create({
      checkedChangeAction,
      onCheckedChange: (_: boolean, details: { cancel(): void }) => details.cancel(),
    })
    instance.api.toggle()
    expect(checkedChangeAction).not.toHaveBeenCalled()
    expect(instance.state.checked).toBe(false)
    expect(instance.state.pending).toBe(false)
  })

  it('shows the prop after a controlled run settles, whether or not the app updated it', async () => {
    const run = deferred()
    const instance = create({ checked: false, checkedChangeAction: () => run.promise })
    instance.api.toggle()
    expect(instance.state.checked).toBe(true)
    instance.update({ checked: true, checkedChangeAction: () => run.promise })
    expect(instance.state.checked).toBe(true)
    run.resolve()
    await flush()
    expect(instance.state.checked).toBe(true)

    const again = deferred()
    const kept = create({ checked: false, checkedChangeAction: () => again.promise })
    kept.api.toggle()
    expect(kept.state.checked).toBe(true)
    again.resolve()
    await flush()
    expect(kept.state.checked).toBe(false)
  })

  it('aborts the signal on destroy and settles nothing afterwards', async () => {
    const run = deferred()
    const onActionError = vi.fn()
    let signal: AbortSignal | undefined
    const instance = create({
      onActionError,
      checkedChangeAction: (_: boolean, details: { signal: AbortSignal }) => {
        signal = details.signal
        return run.promise
      },
    })
    instance.api.toggle()
    instance.destroy()
    await flush()
    expect(signal!.aborted).toBe(true)
    run.reject(new Error('late'))
    await flush()
    expect(onActionError).not.toHaveBeenCalled()
    expect(instance.state.pending).toBe(false)
    expect(instance.state.checked).toBe(false)
  })

  it('aborts the signal on a second destroy, after it was kept again', async () => {
    const signals: AbortSignal[] = []
    const instance = create({
      checkedChangeAction: (_: boolean, details: { signal: AbortSignal }) => {
        signals.push(details.signal)
        return new Promise(() => {})
      },
    })
    instance.keep()
    instance.api.toggle()
    instance.destroy()
    await flush()
    instance.keep()
    instance.api.toggle()
    instance.destroy()
    instance.keep()
    await flush()
    expect(signals.map((signal) => signal.aborted)).toEqual([true, false])
    instance.destroy()
    await flush()
    expect(signals.map((signal) => signal.aborted)).toEqual([true, true])
  })

  it('writes the value at once without an action', () => {
    const instance = create()
    instance.api.toggle()
    expect(instance.state.checked).toBe(true)
    expect(instance.state.pending).toBe(false)
  })
})

it('ignores late successes and failures while a replacement action is pending', async () => {
  const { stateActionRunner } = await import('../../src/action')
  const { createChangeEventDetails } = await import('../../src/events')
  const runs = [deferred(), deferred(), deferred()]
  const action = vi.fn((index: number, _details) => runs[index].promise)
  const onActionError = vi.fn()
  const set = vi.fn()
  const runner = stateActionRunner<number>(
    {
      options: { onActionError },
      instance: { destroyed: false, batch: (fn) => fn() },
      own: vi.fn(),
      set,
    },
    'replace',
    () => action,
  )

  const hold = vi.fn(() => false)
  runner.request(0, createChangeEventDetails('none'))
  runner.request(1, createChangeEventDetails('none'), hold)
  runner.request(2, createChangeEventDetails('none'))
  expect(action.mock.calls[0][1].signal.aborted).toBe(true)
  expect(action.mock.calls[1][1].signal.aborted).toBe(true)
  expect(action.mock.calls[2][1].signal.aborted).toBe(false)
  expect(set).toHaveBeenCalledWith('pending', true)
  set.mockClear()

  runs[0].resolve()
  runs[1].reject(new Error('late'))
  await flush()
  expect(set).not.toHaveBeenCalled()
  expect(hold).not.toHaveBeenCalled()
  expect(onActionError).not.toHaveBeenCalled()

  runs[2].resolve()
  await flush()
  expect(set).toHaveBeenCalledWith('pending', false)
})

async function nestedActionRunner(order: import('../../src/action').ActionOrder) {
  const { createActionRunner } = await import('../../src/action')
  const { createChangeEventDetails } = await import('../../src/events')
  const runs = [deferred(), deferred()]
  const commit = vi.fn()
  let snapshot: import('../../src/action').ActionSnapshot<number> = {
    pending: false,
    value: undefined,
    error: undefined,
  }
  const action = vi.fn((index: number, _details) => runs[index].promise)
  const runner = createActionRunner<number>({
    order,
    action: () => action,
    state: {
      get: () => snapshot,
      set(next) {
        snapshot = next
      },
    },
    batch: (fn) => fn(),
    changed: vi.fn(),
    onError: () => undefined,
    own: vi.fn(),
    destroyed: () => false,
    commit,
  })

  const request = (index: number) => runner.request(index, createChangeEventDetails('none'))
  return { action, commit, request, runs, runner, state: () => snapshot }
}

it('keeps a replacement requested during commit', async () => {
  const { commit, request, runs, state } = await nestedActionRunner('replace')
  commit.mockImplementationOnce(() => request(1))
  request(0)
  runs[0].resolve()
  await flush()
  expect(state()).toMatchObject({ pending: true, value: 1 })
  runs[1].resolve()
  await flush()
  expect(commit.mock.calls.flat()).toEqual([0, 1])
  expect(state().pending).toBe(false)
})

it('prevents abort listeners from restarting an action during disposal', async () => {
  const { action, request, runner, runs, state } = await nestedActionRunner('replace')
  request(0)
  action.mock.calls[0][1].signal.addEventListener('abort', () => request(1))
  runner.dispose()
  expect(action).toHaveBeenCalledOnce()
  expect(state().pending).toBe(false)
  request(1)
  expect(action).toHaveBeenCalledTimes(2)
  runs[1].resolve()
  await flush()
  expect(state().pending).toBe(false)
})

it.each(['queue', 'replace', 'block'] as const)(
  'honors %s when an action synchronously requests another run',
  async (order) => {
    const { action, commit, request, runs, state } = await nestedActionRunner(order)
    action.mockImplementationOnce(() => {
      request(1)
      return runs[0].promise
    })
    request(0)
    expect(action).toHaveBeenCalledTimes(order === 'replace' ? 2 : 1)
    expect(action.mock.calls[0][1].signal.aborted).toBe(order === 'replace')
    expect(state()).toMatchObject({ pending: true, value: order === 'block' ? 0 : 1 })
    runs[0].resolve()
    await flush()
    expect(state().pending).toBe(order !== 'block')
    runs[1].resolve()
    await flush()
    expect(state().pending).toBe(false)
    expect(commit.mock.calls.flat()).toEqual(
      order === 'queue' ? [0, 1] : order === 'replace' ? [1] : [0],
    )
  },
)

it.each(['queue', 'block'] as const)('releases %s when its action scope throws', async (order) => {
  const { action, request, runs, commit } = await nestedActionRunner(order)
  const { setActionScope } = await import('../../src/action')
  setActionScope(() => {
    throw new Error('failed scope')
  })
  try {
    expect(() => request(0)).toThrow('failed scope')
  } finally {
    setActionScope(undefined)
  }
  expect(action).not.toHaveBeenCalled()
  request(1)
  expect(action).toHaveBeenCalledOnce()
  runs[1].resolve()
  await flush()
  expect(commit).toHaveBeenCalledWith(1)
})

it('preserves a replacement started inside a failing scope', async () => {
  const { action, request, runs, commit } = await nestedActionRunner('replace')
  const { setActionScope } = await import('../../src/action')
  setActionScope((call) => {
    setActionScope(undefined)
    call()
    request(1)
    throw new Error('failed scope')
  })
  try {
    expect(() => request(0)).toThrow('failed scope')
  } finally {
    setActionScope(undefined)
  }
  expect(action.mock.calls[0][1].signal.aborted).toBe(true)
  expect(action.mock.calls[1][1].signal.aborted).toBe(false)
  runs[0].resolve()
  runs[1].resolve()
  await flush()
  expect(commit.mock.calls.flat()).toEqual([1])
})

it('keeps independent signals when a group and its item share a change', async () => {
  const group = await nestedActionRunner('queue')
  const item = await nestedActionRunner('queue')
  const { createChangeEventDetails } = await import('../../src/events')
  const shared = createChangeEventDetails('none')
  group.runner.request(0, shared)
  item.runner.request(1, shared)
  const first = group.action.mock.calls[0][1]
  const second = item.action.mock.calls[0][1]
  expect(first).toBe(shared)
  expect(first.signal).not.toBe(second.signal)
  second.cancel()
  expect(first.isCanceled).toBe(true)
  group.runner.dispose()
  expect(first.signal.aborted).toBe(true)
  expect(second.signal.aborted).toBe(false)
  item.runner.dispose()
  expect(second.signal.aborted).toBe(true)
})
