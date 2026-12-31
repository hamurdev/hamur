/**
 * A form restore or property write bypasses the input handler. Discard its draft only after an
 * accepted value write, including a write of the same value. Ordinary edits use context.change.
 */
export function syncExternalValue<Api extends object, Key extends string, Args extends unknown[]>(
  api: Api,
  change: (key: Key, ...args: Args) => boolean,
  sync: (written?: unknown) => void,
): Api {
  return Object.assign(api, {
    '~resetDraft': sync,
    '~change'(key: Key, ...args: Args) {
      const accepted = change(key, ...args)
      if (accepted && key === 'value') sync(args[0])
      return accepted
    },
  })
}
