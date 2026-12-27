export type MaybePromise<T> = T | Promise<T>

/** Read a foreign thenable's getter once. Promise resolution calls the captured method in a job with its original receiver. */
export function pending<T>(value: T | PromiseLike<T>): Promise<T> | undefined {
  if (value instanceof Promise && value.constructor === Promise) return value
  if ((typeof value !== "object" || value === null) && typeof value !== "function") return undefined
  const then = (value as { then?: unknown }).then
  if (typeof then !== "function") return undefined
  return Promise.resolve({
    then(resolve, reject) {
      return Reflect.apply(then, value, [resolve, reject])
    },
  } as PromiseLike<T>) as Promise<T>
}

/** Continue immediately unless the result needs adopting. */
export function whenReady<T, R>(value: T | PromiseLike<T>, next: (value: T) => MaybePromise<R>): MaybePromise<R> {
  const wait = pending(value)
  return wait ? wait.then(next) : next(value as T)
}

/** `work()` with one catch: a synchronous throw and a rejection both reach `caught`. */
export function catching<T>(work: () => MaybePromise<T>, caught: (error: unknown) => MaybePromise<T>): MaybePromise<T> {
  let result: MaybePromise<T>
  try {
    result = work()
  } catch (error) {
    return caught(error)
  }
  return result instanceof Promise ? result.catch(caught) : result
}

/** A promise nobody may await: its rejection is read where it matters, never left unhandled. */
export function quiet<T>(promise: Promise<T>): Promise<T> {
  promise.catch(() => {})
  return promise
}
