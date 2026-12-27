import { afterEach, expect, test } from "bun:test"
import { createRouteTable, layoutName, renderTree, toResolvedRoute, type LazyRoute } from "../../app/routes.ts"
import { keepImports } from "../../shared/memo-import.ts"
import { createPageLoader } from "./pages.ts"
import { loadPageLayers, hasForeignIslands } from "./render.ts"
import { readOwners } from "./reads.ts"

afterEach(() => keepImports(false))

const build = {
  layouts: { store: async () => ({ default: "store" }) },
  appRoot: undefined,
  notFoundHydrate: undefined,
  appId: "shop",
  manifest: { entry: "entry.js", css: [], routes: {}, foreignIslands: ["layout:store", "item:not-found"] },
}

test("aliases share a loaded module but choose independent layouts, props and route keys", async () => {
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

  const load = createPageLoader()
  const match = table.match("/item/a")
  if (!match) throw new Error("Missing match")
  expect(hasForeignIslands(build.manifest, match.chain, undefined, "page")).toBe(false)
  expect(hasForeignIslands(build.manifest, match.chain, undefined, "missing")).toBe(true)
  expect(hasForeignIslands(build.manifest, match.chain, "store", "page")).toBe(true)
  const first = await load(match.chain)
  const render = async (path: string, selected?: string) => {
    const url = new URL(path, "https://example.org")
    const match = table.match(url.pathname)
    if (!match) throw new Error("Missing match")
    const modules = await load(match.chain)
    expect(modules[0]).toBe(first[0])
    const resolved = toResolvedRoute(url, match, modules)
    if (selected) resolved.meta.layout = { name: selected, props: { path } }
    const [layout, root, boundaries, templates] = await loadPageLayers(build, resolved.meta, match)
    return renderTree(match, modules, layout, root, boundaries, templates, resolved).components
  }
  const [a, b] = await Promise.all([render("/item/a?q=1", "store"), render("/alias/b?q=2")])
  expect(a.map((entry) => entry.props)).toEqual([{ path: "/item/a?q=1" }, { id: "a" }])
  expect(b.map((entry) => entry.props)).toEqual([{ id: "b" }])
  expect(b[0]?.key).toBe("/alias/b?q=2")
  expect(calls).toBe(1)
  keepImports(false)
  expect((await load(match.chain))[0]).not.toBe(first[0])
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
  const load = createPageLoader()
  await expect(load(chain)).rejects.toThrow("load")
  expect(await load(chain)).toEqual([{ default: "page" }])
  const match = { chain, path: "/", params: {} }
  const first = await loadPageLayers(build, {}, match)
  value = "second"
  const second = await loadPageLayers(build, {}, match)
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

  const store = layoutName({ layout: "store" }, layouts)
  expect(layoutName({ layout: { name: "store", props: {} } }, layouts)).toBe(store)
  const owners = Object.freeze(readOwners(chain, undefined, layouts))
  expect(readOwners(chain, store, layouts, 1).map((owner) => owner.name)).toEqual(["layout:store", "store"])
  expect(readOwners(chain, store, layouts).map((owner) => owner.name)).toEqual(["layout:store", "store", "items"])
  expect(readOwners(chain, undefined, layouts)).toMatchObject([{ name: "store" }, { name: "items" }])
  expect(owners.map((owner) => owner.name)).toEqual(["store", "items"])
})

test("a layout failure still starts the root and template loaders and leaves the pending page alone", async () => {
  const order: string[] = []
  const match = {
    path: "/",
    params: {},
    chain: [
      {
        name: "item",
        path: "/",
        children: [],
        component: async () => ({ default: "item" }),
        template: async () => {
          order.push("template")
          return { default: "template" }
        },
        get pending(): never {
          throw new Error("not a data-only page")
        },
      },
    ],
  }
  const layers = {
    layouts: {
      store: async () => {
        order.push("layout")
        throw new Error("missing layout")
      },
    },
    appRoot: async () => {
      order.push("root")
      return { default: "root" }
    },
  }
  await expect(loadPageLayers(layers, { layout: "store" }, match)).rejects.toThrow("missing layout")
  expect(order).toEqual(["layout", "root", "template"])
})
