import { mask } from "../../build/source-scan.ts"
import { SCRIPT_LOADERS } from "../../scan/pages.ts"

export const NO_AUTO_IMPORT = "used without an import; Hamur has no auto-imports"

const OWN_EXPORTS = /^(?:app\/)?(composables|utils|stores)\/([^/]+)\.([cm]?[jt]sx?)$/
const OWN_SERVER_EXPORTS = /^server\/utils\/.+\.([cm]?[jt]sx?)$/
const OWN_SHARED_EXPORTS = /^shared\/(?:utils|types)\/[^/]+\.([cm]?[jt]sx?)$/
const EXPORTED_TYPE =
  /(?<![\w$.])export\s+(?:interface|type)\s+([A-Za-z_$][\w$]*)\s*[<{=]|(?<![\w$.])export\s+interface\s+([A-Za-z_$][\w$]*)\s+extends\b/g
/** The package whose module imports the exports of `stores/` for the app. */
const STORES = "@pinia/nuxt"
const OWN_COMPONENT = /^(?:app\/)?components\/(.+)\.vue$/
const pascal = (text: string): string =>
  text
    .split(/[-_.]/)
    .filter(Boolean)
    .map((word) => word[0]!.toUpperCase() + word.slice(1))
    .join("")

/** Nuxt's name for `components/<path>.vue`: its folders and file in PascalCase, a folder dropped when the file name starts with it. */
export function componentName(path: string): string {
  const parts = path.split("/").map(pascal)
  const file = parts.pop()!
  if (file === "Index" && parts.length) return parts.join("")
  if (parts.length && file.startsWith(parts[parts.length - 1]!)) parts.pop()
  return parts.join("") + file
}

/** The names a script exports, and its exported types; none when it does not parse. */
function exportedBy(text: string, ext: string): { names: string[]; types: string[] } {
  try {
    const names = new Bun.Transpiler({ loader: SCRIPT_LOADERS[ext]! }).scan(text).exports
    const types = [...mask(text, { jsx: ext.endsWith("x") }).matchAll(EXPORTED_TYPE)].map(
      (found) => found[1] ?? found[2]!,
    )
    return { names, types: types.filter((name) => !names.includes(name)) }
  } catch {
    return { names: [], types: [] }
  }
}

export interface AutoImport {
  from: string
  default?: boolean
  type?: true
}

export function nuxtImports(texts: ReadonlyMap<string, string>, dependencies: ReadonlySet<string>) {
  const app = new Map<string, AutoImport>()
  const server = new Map<string, AutoImport>()
  const shared = new Map<string, AutoImport>()
  const components = new Map<string, string>()
  for (const [path, text] of texts) {
    const utility = OWN_SERVER_EXPORTS.exec(path)
    const common = OWN_SHARED_EXPORTS.exec(path)
    if (utility || common) {
      const into = utility ? server : shared
      const { names, types } = exportedBy(text, (utility ?? common)![1]!)
      const from = utility ? path : `#${path}`
      for (const name of names) if (name !== "default" && !into.has(name)) into.set(name, { from })
      for (const name of types) if (name !== "default" && !into.has(name)) into.set(name, { from, type: true })
      continue
    }
    const exported = OWN_EXPORTS.exec(path)
    if (exported && (exported[1] !== "stores" || dependencies.has(STORES))) {
      const [, dir, base, ext] = exported
      const { names } = exportedBy(text, ext!)
      const from = `#app/${dir}/${base}.${ext}`
      for (const name of names) {
        const local = name === "default" ? pascal(base!).replace(/^./, (first) => first.toLowerCase()) : name
        if (!app.has(local)) app.set(local, { from, default: name === "default" })
      }
    }
    const component = OWN_COMPONENT.exec(path)
    if (component) {
      const name = componentName(component[1]!)
      if (!components.has(name)) components.set(name, `#app/components/${component[1]}.vue`)
    }
  }
  return { app, server, shared, components }
}
