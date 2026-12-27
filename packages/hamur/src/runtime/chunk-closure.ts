import type { Manifest } from "../build/context.ts"

type ChunkSource = Pick<Manifest, "entry" | "chunks">
export type IndexedManifest = Manifest & { chunkPositions: ReadonlyMap<string, number> }

export function indexChunks<T extends ChunkSource>(manifest: T) {
  const chunkPositions = new Map<string, number>()
  manifest.chunks?.urls.forEach((url, index) => chunkPositions.set(url, index))
  return { ...manifest, chunkPositions }
}

/**
 * `urls` with the client JS files each imports statically, from `manifest.chunks`: a file's imports before it, each file once, the entry
 * left out. A URL that `chunks` does not list is kept where it is, with no imports.
 */
export function chunkClosure(
  { entry, chunks, chunkPositions }: Pick<IndexedManifest, "entry" | "chunks" | "chunkPositions">,
  urls: readonly string[],
): string[] {
  const out: string[] = []
  const extra = new Set<string>()
  const visited = new Set<number>()
  for (const url of urls) {
    if (url === entry) continue
    const root = chunkPositions.get(url)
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
