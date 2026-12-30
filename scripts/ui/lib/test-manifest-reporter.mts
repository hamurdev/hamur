import { writeFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import type { Reporter, TestModule } from 'vitest/node'

const ROOT = resolve(import.meta.dirname, '../../..')

interface GraphModule {
  id: string | null
  file: string | null
  importedModules: Set<GraphModule>
}

/** Writes the repository files each test file loaded (`UI_TEST_MANIFEST`), read from Vite's module graph. */
export default class TestManifestReporter implements Reporter {
  onTestRunEnd(modules: readonly TestModule[]) {
    const out = process.env.UI_TEST_MANIFEST
    if (!out) return
    const manifests: Record<string, string[]> = {}
    for (const test of modules) {
      const { project } = test
      const environments = Object.values((project.browser?.vite ?? project.vite).environments)
      const inputs = new Set<string>()
      const seen = new Set<GraphModule>()
      const visit = (from: GraphModule) => {
        const stack = [from]
        for (let mod = stack.pop(); mod; mod = stack.pop()) {
          if (seen.has(mod)) continue
          seen.add(mod)
          const path = (mod.file ?? mod.id ?? '').replace(/[?#].*$/, '')
          const inside = relative(ROOT, path)
          if (path.startsWith('/') && !inside.startsWith('..') && !inside.includes('node_modules/'))
            inputs.add(inside)
          stack.push(...mod.importedModules)
        }
      }
      let found = false
      for (const environment of environments)
        for (const file of [test.moduleId, ...project.config.setupFiles])
          for (const mod of environment.moduleGraph.getModulesByFile(file) ?? []) {
            found ||= file === test.moduleId
            visit(mod as unknown as GraphModule)
          }
      if (found) manifests[relative(ROOT, test.moduleId)] = [...inputs].toSorted()
    }
    writeFileSync(out, JSON.stringify(manifests))
  }
}
