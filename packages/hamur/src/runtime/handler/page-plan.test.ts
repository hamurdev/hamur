import { afterEach, expect, test } from "bun:test"
import { createRouteTable, renderTree, toResolvedRoute, type LazyRoute } from "../../app/routes.ts"
import { keepImports } from "../../shared/memo-import.ts"
import { createPagePlans } from "./page-plan.ts"

afterEach(() => keepImports(false))

const build = {
  layouts: { store: async () => ({ default: "store" }) },
  appRoot: undefined,
  notFoundHydrate: undefined,
  appId: "shop",
  manifest: { entry: "entry.js", css: [], routes: {}, foreignIslands: ["layout:store", "item:not-found"] },
}

test("a frozen plan serves aliases with independent layouts, props and route keys", async () => {
  keepImports(true)
  let calls = 0
  const route: LazyRoute = {
    name: "item",
    path: "/item/:id",
    aliases: ["/alias/:id"],
    children: [],
    component: async () => {
      calls++
      return { default: "item", meta: { props: true, key: (route: { fullPath: string }) => route.fullPath } }
    },
  }
  const table = createRouteTable([route])
  const planFor = createPagePlans(build)
  const plan = Object.freeze(planFor(table.match("/item/a")!.chain))
  expect(plan.foreign(undefined, false)).toBe(false)
  expect(plan.foreign(undefined, true)).toBe(true)
  expect(plan.foreign("store", false)).toBe(true)
  await plan.modules()
  const render = async (path: string, store: boolean) => {
    const url = new URL(path, "https://example.org")
    const match = table.match(url.pathname)!
    expect(planFor(match.chain)).toBe(plan)
    const modules = await plan.modules()
    const resolved = toResolvedRoute(url, match, modules)
    if (store) resolved.meta.layout = { name: "store", props: { path } }
    const [layout, root, boundaries, templates] = await plan.load(resolved.meta, match, undefined)
    return renderTree(match, modules, layout, root, boundaries, templates, resolved).components
  }
  const [a, b] = await Promise.all([render("/item/a?q=1", true), render("/alias/b?q=2", false)])
  expect(a.map((entry) => entry.props)).toEqual([{ path: "/item/a?q=1" }, { id: "a" }])
  expect(b.map((entry) => entry.props)).toEqual([{ id: "b" }])
  expect(b[0]!.key).toBe("/alias/b?q=2")
  expect(calls).toBe(1)
  keepImports(false)
  expect(planFor([route])).not.toBe(plan)
  await planFor([route]).modules()
  expect(calls).toBe(2)
})

test("a failed page load retries and covering exports stay live", async () => {
  keepImports(true)
  let tries = 0
  let value = "first"
  const chain: LazyRoute[] = [
    {
      name: "page",
      path: "/",
      children: [],
      component: async () => {
        if (!tries++) throw new Error("load")
        return { default: "page" }
      },
      error: async () => ({
        get default() {
          return value
        },
      }),
      template: async () => ({
        get default() {
          return value
        },
      }),
    },
  ]
  const plan = Object.freeze(createPagePlans(build)(chain))
  await expect(plan.modules()).rejects.toThrow("load")
  expect(await plan.modules()).toEqual([{ default: "page" }])
  const match = { chain, path: "/", params: {} }
  const first = await plan.load({}, match, undefined)
  value = "second"
  const second = await plan.load({}, match, undefined)
  expect(first[2]).toEqual([{ error: "first" }])
  expect(first[3]).toEqual(["first"])
  expect(second[2]).toEqual([{ error: "second" }])
  expect(second[3]).toEqual(["second"])
})

test("the layout and failure depth select only the owners of this render", () => {
  keepImports(true)
  const component = async () => ({ default: "page" })
  const chain = ["store", "items"].map((name) => ({
    name,
    path: "/" + name,
    children: [],
    component,
    reads: { item: { i: { "~s": "id" } } },
  }))
  const layouts = { store: Object.assign(build.layouts.store.bind(undefined), { reads: { title: {} } }) }
  const plan = Object.freeze(createPagePlans({ ...build, layouts })(chain))
  const plain = Object.freeze(plan.layout())
  const store = Object.freeze(plan.layout({ layout: "store" }))
  expect(plan.layout({ layout: { name: "store", props: {} } })).toBe(store)
  const owners = Object.freeze(plain.owners())
  expect(store.owners(1).map((owner) => owner.name)).toEqual(["layout:store", "store"])
  expect(store.owners().map((owner) => owner.name)).toEqual(["layout:store", "store", "items"])
  expect(owners).toBe(plain.owners())
  expect(owners.map((owner) => owner.name)).toEqual(["store", "items"])
})
