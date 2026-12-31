/**
 * Which showcase examples a change can affect (`showcase-check.ts --changed <ref>`, the CI's
 * `showcase ssr` jobs): the examples that import a component `scripts/ui/affected.ts` reaches in the adapter
 * package, the examples and example styles a change names, and every example for a change to the check,
 * the server, the site's shared files or a package file the graph does not read.
 */
import { splitPackage } from './lib/layout'
import { affected, changedFiles, isGraphSource, kebab } from './affected'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { isTestFile, ROOT } from './lib/sources'

/** The adapter package each showcase framework runs. */
export const FRAMEWORK_PACKAGES: Record<string, string> = {
  react: 'react-next',
  vue: 'vue',
  svelte: 'svelte',
  angular: 'angular',
  solid: 'solid',
  html: 'web',
}

export interface Reached {
  components: { pkg: string; id: string }[]
}

/** `undefined` when every example is selected, else the component names per framework. */
export function selectExamples(
  files: string[],
  reached: (file: string) => Reached | undefined,
  components: string[],
  frameworks: string[],
  imports: (framework: string, component: string) => Iterable<string>,
): Map<string, Set<string>> | undefined {
  const picked = new Map(frameworks.map((framework) => [framework, new Set<string>()]))
  const importers = new Map<string, Set<string>>()
  for (const framework of frameworks) {
    for (const name of components) {
      for (const id of imports(framework, name)) {
        const key = `${framework}/${id}`
        if (!importers.has(key)) importers.set(key, new Set())
        importers.get(key)!.add(name)
      }
    }
  }
  for (const file of files) {
    const example = /^apps\/ui-examples\/app\/islands\/([^/]+)\/([^/.]+)\./.exec(file)
    if (example) {
      const named = components.filter((name) => example[2].startsWith(name))
      if (!named.length) return undefined
      for (const name of named) picked.get(example[1])?.add(name)
      continue
    }
    const style = /^apps\/ui-examples\/app\/styles\/([^/.]+)\.css$/.exec(file)
    const content = /^apps\/ui-showcase\/src\/content\/([^/.]+)\.md$/.exec(file)
    const styled = components.filter(
      (name) =>
        (style && name.startsWith(style[1])) || (content && kebab(name).startsWith(content[1])),
    )
    if (styled.length) {
      for (const names of picked.values()) for (const name of styled) names.add(name)
      continue
    }
    if (
      file.startsWith('apps/ui-showcase/') ||
      file.startsWith('apps/ui-examples/') ||
      file.startsWith('scripts/ui/showcase-ssr/') ||
      file === 'scripts/ui/showcase-check.ts' ||
      file === 'scripts/ui/showcase-select.ts' ||
      file === 'bun.lock'
    ) {
      return undefined
    }
    const pkg = splitPackage(file)?.pkg
    if (!pkg || !['core', 'dom', 'utils', ...Object.values(FRAMEWORK_PACKAGES)].includes(pkg))
      continue
    if (isTestFile(file) || file.endsWith('.md')) continue
    if (!isGraphSource(file)) return undefined
    for (const hit of reached(file)?.components ?? []) {
      const framework = Object.keys(FRAMEWORK_PACKAGES).find(
        (f) => FRAMEWORK_PACKAGES[f] === hit.pkg,
      )
      for (const name of importers.get(`${framework}/${hit.id}`) ?? [])
        picked.get(framework!)?.add(name)
    }
    if (pkg === 'core' || pkg === 'dom') {
      for (const [framework, names] of picked)
        for (const name of importers.get(`${framework}/ui-${pkg}`) ?? []) names.add(name)
    }
  }
  return picked
}

const EXTENSIONS: Record<string, string[]> = {
  react: ['tsx'],
  vue: ['vue'],
  svelte: ['svelte'],
  angular: ['ts'],
  solid: ['tsx'],
  html: ['html', 'ts'],
}

/** The component ids an example imports, its own files in the folder included; `ui-core` for the barrel. */
export function exampleImports(framework: string, component: string): Set<string> {
  const folder = resolve(ROOT, 'apps/ui-examples/app/islands', framework)
  const found = new Set<string>()
  const seen = new Set<string>()
  const queue = EXTENSIONS[framework].map((extension) =>
    resolve(folder, `${component}.${extension}`),
  )
  for (let file = queue.pop(); file; file = queue.pop()) {
    if (seen.has(file) || !existsSync(file)) continue
    seen.add(file)
    const text = readFileSync(file, 'utf8')
    for (const [, pkg, id] of text.matchAll(/['"]@hamur\/(ui-[a-z]+)(?:\/([\w-]+))?[^'"]*['"]/g))
      found.add(pkg === 'ui-core' || pkg === 'ui-dom' ? pkg : (id ?? pkg))
    for (const [, path] of text.matchAll(/['"](\.\/[^'"]+)['"]/g))
      for (const extension of ['', ...EXTENSIONS[framework].map((e) => `.${e}`), '.ts'])
        queue.push(resolve(folder, `${path}${extension}`))
  }
  return found
}

/**
 * The components of `ids` whose server HTML a change since `ref` can affect, in any package;
 * `undefined` for all of them.
 */
export function componentsSince(ref: string, ids: string[]): string[] | undefined {
  const files = changedFiles(ref)
  const packages = ['core', 'dom', 'utils', ...Object.values(FRAMEWORK_PACKAGES)]
  const read = files.filter(
    (file) =>
      !isTestFile(file) &&
      !file.endsWith('.md') &&
      packages.includes(splitPackage(file)?.pkg ?? ''),
  )
  if (
    files.some((file) => file.startsWith('scripts/ui/ssr-html/') || file === 'bun.lock') ||
    read.some((file) => !isGraphSource(file))
  )
    return undefined
  const reached = new Set(
    [...affected(ref, read, ids).values()].flatMap((reach) => reach.components.map(({ id }) => id)),
  )
  return ids.filter((id) => reached.has(id))
}

/** The selection for the changes since `ref`, as `showcase-check.ts` reads it. */
export function selectionSince(ref: string, components: string[], frameworks: string[]) {
  const files = changedFiles(ref)
  const imports = new Map<string, Set<string>>()
  for (const framework of frameworks)
    for (const name of components)
      imports.set(`${framework}/${name}`, exampleImports(framework, name))
  const ids = new Set([
    ...components.map(kebab),
    ...[...imports.values()].flatMap((set) => [...set]),
  ])
  const reaches = affected(ref, files, ids)
  return selectExamples(
    files,
    (file) => reaches.get(file),
    components,
    frameworks,
    (framework, name) => imports.get(`${framework}/${name}`)!,
  )
}
