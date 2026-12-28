import { join } from "node:path"
import { pathToFileURL } from "node:url"
import type { CollectionDefinition } from "@hamur/content"

/** The collections of the app's `content.config.ts`, by name, in its order. */
export async function contentCollections(rootDir: string): Promise<Record<string, CollectionDefinition>> {
  const path = join(rootDir, "content.config.ts")
  if (!(await Bun.file(path).exists())) return {}
  const config = (await import(pathToFileURL(path).href)) as {
    default?: { collections?: Record<string, CollectionDefinition> }
  }
  return config.default?.collections ?? {}
}

/** The collections of the app's `content.config.ts` that are read from rows, `store: "db"`, in its order. */
export async function dbCollectionsOf(rootDir: string): Promise<Array<[string, CollectionDefinition]>> {
  return Object.entries(await contentCollections(rootDir)).filter(([, collection]) => collection.store === "db")
}
