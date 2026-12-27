/** A caller may drop next(), even when the rest rejects. */
export function nextPromise<T>(work: () => Promise<T>): Promise<T> {
  const result = work()
  void result.catch(() => {})
  return result
}
