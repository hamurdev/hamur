import type { Manifest } from "../build/context.ts"

type Chunks = NonNullable<Manifest["chunks"]>

export function positionsOf(chunks: Chunks): Map<string, number> {
  return new Map(chunks.urls.map((url, at) => [url, at]))
}

/**
 * `urls` with the client JS files each imports statically, from `manifest.chunks`: a file's imports before it, each file once, the entry
 * left out. A URL that `chunks` does not list is kept where it is, with no imports.
 */

export function chunkClosure(
  { entry, chunks }: Pick<Manifest, "entry" | "chunks">,
  urls: readonly string[],
  positions = chunks && positionsOf(chunks),
): string[] {
  const out: string[] = []
  const extra = new Set<string>()
  const visited = new Set<number>()
  for (const url of urls) {
    if (url === entry) continue
    const root = positions?.get(url)
    if (!chunks || root === undefined) {
      if (!extra.has(url)) out.push(url)
      extra.add(url)
      continue
    }
    if (visited.has(root)) continue
    visited.add(root)
    // An explicit stack keeps deep import graphs off the call stack.
    const stack = [{ index: root, next: 0 }]
    while (stack.length) {
      const frame = stack.at(-1)
      if (!frame) break
      const child = chunks.imports[frame.index]?.[frame.next++]
      if (child === undefined) {
        const file = chunks.urls[frame.index]
        if (file !== undefined) out.push(file)
        stack.pop()
      } else if (!visited.has(child)) {
        visited.add(child)
        stack.push({ index: child, next: 0 })
      }
    }
  }
  return out
}
