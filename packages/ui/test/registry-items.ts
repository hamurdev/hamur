import { registry, type Framework } from '../registry.ts'
import { buildRegistry, type Item } from '../scripts/build-registry.ts'

const items = new Map<Framework, Record<string, Item>>()

/** The app fixture and its assertions share the same emitted files for one framework. */
export function registryItems(framework: Framework) {
  const cached = items.get(framework)
  if (cached) return cached
  const entries = registry
    .filter((entry) => entry.ready.includes(framework))
    .map((entry) => ({ ...entry, ready: [framework] }))
  const built = buildRegistry({ entries }).items[framework]!
  items.set(framework, built)
  return built
}
