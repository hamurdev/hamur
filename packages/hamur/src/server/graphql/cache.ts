export interface LRU<K, V> {
  get(key: K): V | undefined
  set(key: K, value: V, weight?: number): void
  /** Adds to the weight of an entry that got heavier. Nothing happens when `key` no longer holds `value`. */
  grow(key: K, value: V, weight: number): void
  delete(key: K): boolean
  clear(): void
  readonly size: number
  readonly weight: number
}

/**
 * A `Map` in insertion order: a hit moves the entry to the end, a full cache drops the oldest until `max` entries and
 * `maxWeight` hold. `max` 0 stores nothing, and an entry heavier than `maxWeight` is not stored.
 */
export function createLRU<K, V>(max: number, maxWeight = Number.POSITIVE_INFINITY): LRU<K, V> {
  // The entry keeps its first key: an equal string from a later request would be a second copy of the text.
  const map = new Map<K, { key: K; value: V; weight: number }>()
  let total = 0

  function remove(key: K): boolean {
    const entry = map.get(key)
    if (!entry) return false
    total -= entry.weight
    return map.delete(key)
  }

  function trim() {
    while (map.size > max || total > maxWeight) remove(map.keys().next().value as K)
  }

  return {
    get(key) {
      const entry = map.get(key)
      if (!entry) return undefined
      map.delete(key)
      map.set(entry.key, entry)
      return entry.value
    },
    set(key, value, weight = 0) {
      remove(key)
      if (max <= 0 || weight > maxWeight) return
      map.set(key, { key, value, weight })
      total += weight
      trim()
    },
    grow(key, value, weight) {
      const entry = map.get(key)
      if (entry?.value !== value) return
      entry.weight += weight
      total += weight
      if (entry.weight > maxWeight) remove(key)
      trim()
    },
    delete: remove,
    clear() {
      map.clear()
      total = 0
    },
    get size() {
      return map.size
    },
    get weight() {
      return total
    },
  }
}
