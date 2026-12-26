import { planAssets } from "./assets.ts"
import type { Manifest } from "../../build/context.ts"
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
  manifest: Manifest
  appId: string
}

/** A missing layer still joins the other loaders one tick after its empty per-level tasks. */
async function emptyLayers(): Promise<never[]> {
  await undefined
  return []
}

function layoutPlan(build: PageBuild, chain: LazyRoute[], name: string | undefined) {
  let owners: ReadOwner[] | undefined
  return {
    name,
    assets: planAssets(build.manifest, chain, name, build.appId),
    owners(failedAt?: number) {
      if (failedAt !== undefined) return readOwners(chain.slice(0, failedAt), name, build.layouts)
      return (owners ??= readOwners(chain, name, build.layouts))
    },
  }
}

type LayoutPlans = Map<string, WeakMap<LazyRoute[], ReturnType<typeof layoutPlan>>>

function compose(chain: LazyRoute[], build: PageBuild, keep: boolean, layouts: LayoutPlans) {
  const leaf = chain.at(-1)
  const island = leaf ? leaf.islands === true : build.notFoundHydrate === "islands"
  const file = leaf?.file ?? leaf?.name ?? ""
  const islandPage = island ? { file: file.slice(file.lastIndexOf("/app/") + 1) } : undefined
  const foreign = build.manifest.foreignIslands
  const host = foreign?.some((key) => key === "root" || chain.some((entry) => entry.name === key))
  const missing = foreign?.some(
    (key) => key === ":not-found" || chain.some((entry) => key === `${entry.name}:not-found`),
  )
  const boundaries = !keep || chain.some((entry) => entry.error || entry.notFound)
  const templates = !keep || chain.some((entry) => entry.template)
  const shell = !keep || chain.every((entry) => entry.shellMeta)
  const reuse = keep && !chain.some((entry) => entry.folderConfig?.length)
  let plain: ReturnType<typeof layoutPlan> | undefined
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
    layout(meta?: ResolvedRoute["meta"]) {
      const name = meta && layoutName(meta, build.layouts)
      if (name === undefined) return (plain ??= layoutPlan(build, chain, undefined))
      const records = keep ? layouts.get(name) : undefined
      if (!records) return layoutPlan(build, chain, name)
      let plan = records.get(chain)
      if (!plan) records.set(chain, (plan = layoutPlan(build, chain, name)))
      return plan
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
  const layouts: LayoutPlans = new Map()
  for (const name of Object.keys(build.layouts)) layouts.set(name, new WeakMap())
  const plans = new WeakMap<LazyRoute[], ReturnType<typeof compose>>()
  return (chain: LazyRoute[]) => {
    if (!keepsImports() || !chain.length) return compose(chain, build, false, layouts)
    let plan = plans.get(chain)
    if (!plan) plans.set(chain, (plan = compose(chain, build, true, layouts)))
    return plan
  }
}
