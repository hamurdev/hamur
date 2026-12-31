/** Where the load of a browser-only package stands. */
export type BrowserModuleState = 'idle' | 'loading' | 'ready' | 'failed'

export interface BrowserModule<T> {
  /** Calls `load` the first time; every call returns the same promise, a rejected one included. */
  load(): Promise<T>
  readonly state: BrowserModuleState
  /** What `load` resolved to, `undefined` until then. */
  readonly module: T | undefined
}

/**
 * A module that only a browser can evaluate, loaded once: `load` is an `import()` that a component
 * calls when it mounts. A failure is remembered and not retried.
 */
export function browserModule<T>(load: () => Promise<T>): BrowserModule<T> {
  let state: BrowserModuleState = 'idle'
  let module: T | undefined
  let loaded: Promise<T> | undefined
  return {
    load() {
      if (!loaded) {
        state = 'loading'
        let start!: () => void
        loaded = new Promise<T>((resolve, reject) => {
          start = () => {
            try {
              const result = load()
              if (result === loaded) {
                reject(new TypeError('Circular browser module load'))
                return
              }
              resolve(result)
            } catch (error) {
              reject(error)
            }
          }
        }).then(
          (value) => {
            module = value
            state = 'ready'
            return value
          },
          (error: unknown) => {
            state = 'failed'
            throw error
          },
        )
        start()
      }
      return loaded
    },
    get state() {
      return state
    },
    get module() {
      return module
    },
  }
}
