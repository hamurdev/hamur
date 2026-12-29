type Props = Record<string | symbol, any>

/** The author's `aria-label` and `aria-labelledby` go to the slot, which writes them, not to the element. */
export function useLabelled(slotProps: () => Props, rest: () => Props) {
  return {
    slot: () => ({
      ...slotProps(),
      'aria-label': rest()['aria-label'],
      'aria-labelledby': rest()['aria-labelledby'],
    }),
    rest: withoutLabels(rest),
  }
}

function withoutLabels(rest: () => Props) {
  return () => {
    const { 'aria-label': _, 'aria-labelledby': __, ...others } = rest()
    return others
  }
}

/** Root slots already read both names from slotFromRest. */
export function useLabelledRoot(
  _instance: unknown,
  _id: string,
  _options: unknown,
  rest: () => Props,
) {
  return withoutLabels(rest)
}
