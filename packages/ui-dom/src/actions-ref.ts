type ActionsRef<T> = { current: T | null } | ((value: T | null) => void)

/** A reactive ref can wrap the object in a proxy while preserving its methods. */
export function bindActions<T>(ref: ActionsRef<T> | null | undefined, actions: T, key: keyof T) {
  if (!ref) return () => {}
  if (typeof ref === 'function') {
    ref(actions)
    return () => ref(null)
  }
  ref.current = actions
  return () => {
    if (ref.current?.[key] === actions[key]) ref.current = null
  }
}

/** Adopt pre-upgrade properties and handle replacements until the custom element disconnects. */
export function bindElementActions<T>(element: HTMLElement, actions: T, key: keyof T) {
  const host = element as HTMLElement & { actionsRef?: ActionsRef<T> }
  let ref = host.actionsRef
  let release: (() => void) | undefined = bindActions(ref, actions, key)
  Object.defineProperty(host, 'actionsRef', {
    configurable: true,
    enumerable: true,
    get: () => ref,
    set(next) {
      release?.()
      ref = next
      release = host.isConnected ? bindActions(ref, actions, key) : undefined
    },
  })
  return () => {
    release?.()
    delete host.actionsRef
    if (ref) host.actionsRef = ref
  }
}
