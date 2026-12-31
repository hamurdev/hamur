export const BATCH_CONCURRENCY = 16

/** `Promise.all` of `work` over `items` with at most `limit` in flight, in order; after a failure nothing new starts and the failure of the lowest index is thrown. */
export async function mapLimited<T, R>(
  items: T[],
  work: (item: T) => Promise<R>,
  limit = BATCH_CONCURRENCY,
): Promise<R[]> {
  const results: R[] = new Array(items.length)
  const failures = new Map<number, unknown>()
  let next = 0
  const lane = async () => {
    while (!failures.size && next < items.length) {
      const i = next++
      try {
        results[i] = await work(items[i]!)
      } catch (error) {
        failures.set(i, error)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane))
  if (failures.size) throw failures.get(Math.min(...failures.keys()))
  return results
}
