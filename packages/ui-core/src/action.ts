import type { ReactiveCell } from './controllable-state'
import type { ChangeEventDetails } from './events'
import { registerActions } from './primitive/actionRegistry'
import { controlledKey, prepareChange, sharedDetails } from './primitive/controlled'
import type { ControlledInit, ControlledKey } from './primitive/controlled'
import type { Field } from './primitive/store'
import type { Tracker } from './primitive/reactive'
import type { ChangeInit } from './primitive/types'

/** How a change made while a run is pending is ordered (decision 210, row 5). */
export type ActionOrder = 'queue' | 'replace' | 'block'

/**
 * The details `on<Key>Change` received, with the run's signal. If the details already have
 * a signal or cannot accept one, the action and its error handler share a copy with the same
 * cancellation state.
 */
export type ActionDetails<D = ChangeEventDetails> = D & {
  /** Aborted when this run is superseded ('replace') or the instance is destroyed. */
  readonly signal: AbortSignal
}

/** An action prop: a plain function, sync or returning a promise. */
export type ChangeAction<T, D = ChangeEventDetails> = (
  value: T,
  details: ActionDetails<D>,
) => unknown

/** A key's action state, one cell: a run pending or waiting, the value it shows, the last failure. */
export interface ActionSnapshot<T> {
  readonly pending: boolean
  readonly value: T | undefined
  readonly error: unknown
}

const IDLE: ActionSnapshot<any> = { pending: false, value: undefined, error: undefined }

export interface ActionRunnerOptions<T> {
  readonly state: ReactiveCell<ActionSnapshot<T>>
  readonly batch: <R>(fn: () => R) => R
  readonly order: ActionOrder
  /** Writes the confirmed value (uncontrolled); a controlled key's write does nothing. */
  commit(value: T): void
  /** The action of the key now, `undefined` when the author gave none. */
  action(): ChangeAction<T, any> | undefined
  onError(): ((error: unknown, details: any) => void) | undefined
  /** Reports a change of the runner's state to the instance's `version`. */
  changed(): void
  /** Puts back what a failed run left written (a committed value the key already holds). */
  rollback?(): void
  /** Whether the action runs outside the action scope, so the app's updates inside it show at once. */
  readonly unscoped?: boolean
  /** Registers a cleanup with the instance. */
  own(cleanup: () => void): void
  destroyed(): boolean
}

export interface ActionRunner<T> {
  /** After `on<Key>Change`, not canceled: false when the key has no action, so the caller writes. */
  request(value: T, details: ChangeEventDetails, hold?: ChangeHold): boolean
  /** Aborts every run and shows the confirmed value again. */
  dispose(): void
}

type ChangeHold = ChangeInit<string, unknown>['hold']

const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  (typeof value === 'object' || typeof value === 'function') &&
  value !== null &&
  typeof (value as { then?: unknown }).then === 'function'

type Scope = (call: () => Promise<void> | undefined) => void

let scope: Scope | undefined

/**
 * The scope every action call runs in, but an unscoped runner's: React's renderer gives
 * `startTransition`, so the app's updates inside an action are Transition updates (decision 210,
 * row 18).
 */
export function setActionScope(fn: Scope | undefined) {
  scope = fn
}

const report = (error: unknown) =>
  typeof reportError === 'function' ? reportError(error) : console.error(error)

/**
 * The async action of one controlled key (decision 210, `log/async-actions.md` section 7): shows
 * the requested value while a run is pending, orders the runs, rolls back to the last confirmed
 * value on a failure and reports it. Made only for a key whose descriptor declares an action.
 */
export function createActionRunner<T>(options: ActionRunnerOptions<T>): ActionRunner<T> {
  const { batch, order, state } = options
  let running: AbortController | undefined
  let waiting: (() => void) | undefined
  let owned = false

  const write = (next: Partial<ActionSnapshot<T>>) => {
    const current = state.get()
    if (Object.keys(next).every((key) => Object.is(current[key as 'value'], next[key as 'value'])))
      return
    batch(() => {
      state.set({ ...current, ...next })
      options.changed()
    })
  }
  const end = (error?: unknown) => {
    running = waiting = undefined
    write({ ...IDLE, error })
  }

  function start(
    value: T,
    details: ChangeEventDetails,
    action: ChangeAction<T, any>,
    hold?: ChangeHold,
  ) {
    const controller = new AbortController()
    // Both abort listeners and the action itself can synchronously request another change.
    const previous = running
    running = controller
    previous?.abort()
    if (running !== controller) return
    const { signal } = controller
    const succeed = () => {
      if (running !== controller) return
      batch(() => {
        options.commit(value)
        if (running !== controller) return
        const next = waiting
        running = waiting = undefined
        if (next) next()
        else end()
      })
    }
    const fail = (reason: unknown) => {
      if (running !== controller) return
      const rollBack = () => {
        if (running !== controller || signal.aborted) return
        end(reason)
        options.rollback?.()
        const onError = options.onError()
        if (onError) onError(reason, details)
        else report(reason)
      }
      if (!hold?.(rollBack)) rollBack()
    }

    let pending: Promise<unknown> | undefined
    let failure: (() => void) | undefined
    const call = () => {
      try {
        const result = action(value, details)
        if (isThenable(result)) pending = Promise.resolve(result)
      } catch (reason) {
        failure = () => fail(reason)
      }
      // The scope's promise never rejects: the failure is the runner's, not the renderer's.
      return pending?.then(noop, noop)
    }
    try {
      if ('signal' in details || !Reflect.set(details, 'signal', signal)) {
        // Group and item actions can share details. Keep cancellation live across both runs.
        details = Object.create(Object.getPrototypeOf(details), {
          ...Object.getOwnPropertyDescriptors(details),
          signal: { value: signal, enumerable: true, writable: true },
        })
      }
      if (scope && !options.unscoped) scope(call)
      else call()
    } catch (error) {
      // A failing scope may already have started a replacement.
      if (running === controller) dispose()
      throw error
    }
    if (failure) return failure()
    if (!pending) return succeed()
    if (running === controller) write(waiting ? { pending: true } : { pending: true, value })
    pending.then(succeed, fail)
  }

  const dispose = () => {
    running?.abort()
    if (running) end()
  }
  // An instance destroyed and kept again in the same task (StrictMode) keeps its runs.
  const own = () => {
    owned = true
    options.own(() =>
      queueMicrotask(() => {
        owned = false
        if (options.destroyed()) dispose()
        else own()
      }),
    )
  }

  return {
    request(value, details, hold) {
      if (running?.signal.aborted) return true
      const action = options.action()
      if (!action) return false
      if (!owned) own()
      if (state.get().error !== undefined) write({ error: undefined })
      if (!running || order === 'replace') {
        start(value, details, action, hold)
      } else if (order === 'queue') {
        waiting = () => start(value, details, action, hold)
        write({ value })
      }
      return true
    },
    dispose,
  }
}

function noop() {}

/**
 * A controlled key with an action (`opt.action`): the key's `on<Key>Change` runs first, then the
 * option `<key>ChangeAction` in a runner whose requested value the key shows while it is pending.
 * The state keys `pending` and `actionError` read the runner.
 */
export function actionKey(init: ControlledInit): ControlledKey {
  return new ActionKey(init, controlledKey(init), 'ChangeAction')
}

/**
 * A controlled key with a committed action (`opt.action(descriptor, 'committed')`): the key
 * changes as it does without one, and the option `<key>CommittedAction` runs when the value is
 * committed (`context.change` with `commit: true`). A failure writes the last confirmed value back.
 */
export function committedActionKey(init: ControlledInit): ControlledKey {
  return new ActionKey(init, controlledKey(init), 'CommittedAction')
}

// A class, not closures: a Switch without a run keeps one object and one plain field.
class ActionKey implements ControlledKey {
  readonly field: Field<ActionSnapshot<unknown>> = { value: IDLE }
  runner: ActionRunner<unknown> | undefined
  confirmed: unknown
  known = false
  readonly write: ControlledKey['write']

  constructor(
    readonly init: ControlledInit,
    readonly base: ControlledKey,
    readonly suffix: 'ChangeAction' | 'CommittedAction',
  ) {
    this.write = base.write
    init.core.stores.pending = new ActionStore(this, 'pending')
    init.core.stores.actionError = new ActionStore(this, 'error')
  }

  snapshot(tracker: Tracker | undefined) {
    return this.init.core.read(this.field, tracker)
  }

  view(tracker: Tracker | undefined) {
    const current = this.snapshot(tracker)
    return current.pending && this.suffix === 'ChangeAction'
      ? current.value
      : this.base.view(tracker)
  }

  change(...[value, change, source, callback]: Parameters<ControlledKey['change']>) {
    if (this.suffix === 'CommittedAction') {
      if (change.commit) {
        const details = sharedDetails(change.shared, source)
        return this.commit(value, details as ChangeEventDetails) ? details : undefined
      }
      if (!this.known) this.remember(this.base.view(undefined))
      return this.base.change(value, change, source, callback)
    }
    const details = prepareChange(value, change, source, callback)
    if (!details) return undefined
    if (change.automatic || !this.request(value, details, change.hold)) this.base.write(value)
    return details
  }

  commit(value: unknown, details: ChangeEventDetails) {
    if (!this.known) this.remember(value)
    return this.request(value, details)
  }

  remember(value: unknown) {
    this.known = true
    this.confirmed = value
  }

  request(value: unknown, details: ChangeEventDetails, hold?: ChangeHold) {
    const { init, field } = this
    const option = () => init.core.optionFields[`${init.key}${this.suffix}`]?.value
    if (!this.runner && !option()) return false
    if (!this.runner) {
      const committed = this.suffix === 'CommittedAction'
      this.runner = createActionRunner<unknown>({
        state: {
          get: () => field.value,
          set(next) {
            field.value = next
            field.cell?.set(next)
          },
        },
        batch: init.reactivity.batch,
        order: 'queue',
        commit: committed ? (confirmed) => this.remember(confirmed) : this.base.write,
        rollback: committed ? () => this.base.write(this.confirmed) : undefined,
        action: option as () => ChangeAction<unknown> | undefined,
        onError: () =>
          init.core.optionFields.onActionError?.value as ((error: unknown) => void) | undefined,
        changed: init.wrote,
        own: init.own,
        destroyed: init.destroyed,
      })
    }
    return this.runner.request(value, details, hold)
  }
}

class ActionStore {
  constructor(
    readonly key: ActionKey,
    readonly name: 'pending' | 'error',
  ) {}

  view(tracker: Tracker | undefined) {
    return this.key.snapshot(tracker)[this.name]
  }
}

/** What a primitive's `api` gives an action that belongs to no controlled key. */
export interface StateActionContext {
  readonly options: object
  readonly instance: { readonly destroyed: boolean; batch<R>(fn: () => R): R }
  set(key: any, value: any): void
  own(cleanup: () => void): void
}

const stateRunners = new WeakMap<object, ActionRunner<any>>()

/**
 * The runner of an action that belongs to no controlled key (Button's click, Form's submit): its
 * snapshot is the primitive's state keys `pending` and `actionError`. One per instance.
 */
export function stateActionRunner<T>(
  context: StateActionContext,
  order: ActionOrder,
  action: () => ChangeAction<T, any> | undefined,
  unscoped?: boolean,
): ActionRunner<T> {
  let runner = stateRunners.get(context.instance)
  if (!runner) {
    let snapshot: ActionSnapshot<T> = IDLE
    runner = createActionRunner<T>({
      state: {
        get: () => snapshot,
        set(next) {
          snapshot = next
          context.set('pending', next.pending)
          context.set('actionError', next.error)
        },
      },
      batch: context.instance.batch,
      order,
      commit: noop,
      action,
      onError: () =>
        (context.options as { onActionError?: (error: unknown) => void }).onActionError,
      changed: noop,
      unscoped,
      own: context.own,
      destroyed: () => context.instance.destroyed,
    })
    stateRunners.set(context.instance, runner)
  }
  return runner
}

/** Makes the runners of the lazy actions (`opt.lazyAction`, Button, Form) available to the instances made from now on. */
export const enableActions = () =>
  registerActions({
    change: actionKey,
    committed: committedActionKey,
    state: stateActionRunner,
  })
