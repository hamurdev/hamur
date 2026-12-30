import { writeFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import type { Reporter, TestModule } from 'vitest/node'
import type { TestManifests } from './test-manifest'

const ROOT = resolve(import.meta.dirname, '../../..')

interface GraphModule {
  id: string | null
  file: string | null
  importedModules: Set<GraphModule>
}

/**
 * Writes what each test file's result came from (`UI_TEST_MANIFEST`): the repository files it loaded, read
 * from Vite's module graph, and the files its project's config loaded.
 */
export default class TestManifestReporter implements Reporter {
  onTestRunEnd(modules: readonly TestModule[]) {
    const out = process.env.UI_TEST_MANIFEST
    if (!out) return
    const manifests: TestManifests = { config: [], files: {} }
    const config = new Set<string>()
    const inRepository = (path: string) => {
      const inside = relative(ROOT, path)
      return path.startsWith('/') && !inside.startsWith('..') && !inside.includes('node_modules/')
        ? inside
        : undefined
    }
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
          const inside = inRepository((mod.file ?? mod.id ?? '').replace(/[?#].*$/, ''))
          if (inside) inputs.add(inside)
          stack.push(...mod.importedModules)
        }
      }
      for (const file of project.vite.config.configFileDependencies) {
        const inside = inRepository(resolve(ROOT, file))
        if (inside) config.add(inside)
      }
      let found = false
      for (const environment of environments)
        for (const file of [test.moduleId, ...project.config.setupFiles])
          for (const mod of environment.moduleGraph.getModulesByFile(file) ?? []) {
            found ||= file === test.moduleId
            visit(mod as unknown as GraphModule)
          }
      if (found) manifests.files[relative(ROOT, test.moduleId)] = [...inputs].toSorted()
    }
    manifests.config = [...config].toSorted()
    writeFileSync(out, JSON.stringify(manifests))
  }
}
