import type { ResolvedRoute } from "../../adapter/types.ts"
import {
  type AppRootLoader,
  appRootOf,
  type LayoutMap,
  layoutName,
  type LazyRoute,
  loadAppRoot,
  loadBoundaries,
  loadLayout,
  loadModules,
  loadPending,
  loadSlots,
  loadTemplates,
  type PageModule,
  type TableMatch,
} from "../../app/routes.ts"
import { readOwners, type ReadOwner } from "./reads.ts"
import { keepsImports } from "../../shared/memo-import.ts"
import { knownShell, type SsrMode } from "../ssr-mode.ts"

interface PageBuild {
  layouts: LayoutMap
  appRoot: AppRootLoader | undefined
  notFoundHydrate: "full" | "islands" | undefined
  foreignIslands: string[] | undefined
}

/** A missing layer still joins the other loaders one tick after its empty per-level tasks. */
async function emptyLayers(): Promise<never[]> {
  await undefined
  return []
}

function compose(chain: LazyRoute[], build: PageBuild, keep: boolean) {
  const leaf = chain.at(-1)
  const island = leaf ? leaf.islands === true : build.notFoundHydrate === "islands"
  const file = leaf?.file ?? leaf?.name ?? ""
  const islandPage = island ? { file: file.slice(file.lastIndexOf("/app/") + 1) } : undefined
  const foreign = build.foreignIslands
  const host = foreign?.some((key) => key === "root" || chain.some((entry) => entry.name === key))
  const missing = foreign?.some(
    (key) => key === ":not-found" || chain.some((entry) => key === `${entry.name}:not-found`),
  )
  const boundaries = !keep || chain.some((entry) => entry.error || entry.notFound)
  const templates = !keep || chain.some((entry) => entry.template)
  const shell = !keep || chain.every((entry) => entry.shellMeta)
  const reuse = keep && !chain.some((entry) => entry.folderConfig?.length)
  let owners: ReadOwner[] | undefined
  let modules: PageModule[] | undefined

  return {
    leaf,
    islandPage,
    shell: (base: SsrMode) => (shell ? knownShell(base, chain) : undefined),
    // Loading folder configs also reads their current meta exports. Only retain successful namespaces.
    async modules() {
      if (!reuse) return loadModules(chain)
      return (modules ??= await loadModules(chain))
    },
    layout: (meta: ResolvedRoute["meta"]) => layoutName(meta, build.layouts),
    owners(layout?: string, failedAt?: number) {
      if (failedAt !== undefined || !keep || (layout !== undefined && build.layouts[layout]?.reads))
        return readOwners(failedAt === undefined ? chain : chain.slice(0, failedAt), layout, build.layouts)
      return (owners ??= readOwners(chain, undefined, build.layouts))
    },
    foreign: (layout: string | undefined, missed: boolean) =>
      !island && !!(host || (missed && missing) || foreign?.includes(`layout:${layout}`)),
    load(meta: ResolvedRoute["meta"], match: TableMatch, at: number | undefined) {
      const layout = loadLayout(meta, build.layouts)
      const root = loadAppRoot(appRootOf(build.appRoot, meta))
      const empty = !boundaries && !templates && chain.length ? emptyLayers() : []
      return Promise.all([
        layout,
        root,
        boundaries ? loadBoundaries(chain) : empty,
        templates ? loadTemplates(chain) : empty,
        match.slots?.length ? loadSlots(match) : [],
        at === undefined ? undefined : loadPending(chain[at]!),
      ])
    },
  }
}

/** One table per handler. The route table gives aliases the same chain and slots their own matches. */
export function createPagePlans(build: PageBuild) {
  const plans = new WeakMap<LazyRoute[], ReturnType<typeof compose>>()
  return (chain: LazyRoute[]) => {
    if (!keepsImports() || !chain.length) return compose(chain, build, false)
    let plan = plans.get(chain)
    if (!plan) plans.set(chain, (plan = compose(chain, build, true)))
    return plan
  }
}
