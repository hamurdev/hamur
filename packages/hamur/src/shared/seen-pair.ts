/** A shared branch can be paired with different records in the other graph. */
export function seenPair(pairs: Map<object, Set<object>>, a: object, b: object): boolean {
  let others = pairs.get(a)
  if (!others) pairs.set(a, (others = new Set()))
  if (others.has(b)) return true
  others.add(b)
  return false
}
