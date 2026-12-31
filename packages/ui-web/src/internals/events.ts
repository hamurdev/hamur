import { changeKey } from '@hamur/ui-core/primitive/options'
import { silent } from './primitive'

type Props = Record<string, any>

const made = new WeakMap<Element, Props>()

/**
 * A root's `on<Key>Change` options for `keys`: each calls the callback written as the property,
 * then dispatches `<key>change` with `{ value, details }`, as a controlled key's change on web.
 * One function per key and element, so the options stay the same between reads.
 */
export function changeEvents(host: HTMLElement, keys: readonly string[]) {
  let own = made.get(host)
  if (!own) {
    own = {}
    for (const key of keys) {
      const name = changeKey(key)
      own[name] = (value: unknown, details: unknown) => {
        if (silent) return
        ;(host as Props)[name]?.(value, details)
        host.dispatchEvent(
          new CustomEvent(`${key.toLowerCase()}change`, {
            detail: { value, details },
            composed: true,
          }),
        )
      }
    }
    made.set(host, own)
  }
  return own
}
