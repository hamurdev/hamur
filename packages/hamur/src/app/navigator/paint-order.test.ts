import { afterEach, beforeEach, expect, test } from "bun:test"
import { createError } from "../error.ts"
import * as viewTransitions from "../view-transition.ts"
import { install, installHead, page, quiet, readPage, routesAnswer, setup, testApp, uninstall } from "./test-helpers.ts"

beforeEach(install)
afterEach(() => uninstall())

for (const boundary of [false, true]) {
  for (const view of [false, true]) {
    for (const waits of [false, true]) {
      const name = boundary ? "boundary" : "page"
      test(`${name} paint order with viewTransition=${view} and a ${waits ? "promised" : "synchronous"} update`, () =>
        quiet(async () => {
          const calls: string[] = []
          const note = (event: string) => void calls.push(event)
          const app = testApp()
          for (const hook of [
            "page:start",
            "page:data",
            "page:error",
            "page:finish",
            "page:rendered",
            "page:view-transition:start",
          ] as const)
            app.hooks!.hook(hook, () => note(hook))
          app.head.apply = () => note("head")
          const dom = installHead([{ href: "/old.css" }])
          const old = dom.find("/old.css")
          const remove = old.remove
          old.remove = () => {
            note("styles")
            remove()
          }
          Object.assign(document, {
            documentElement: { dataset: {} },
            startViewTransition(update: () => unknown) {
              note("view")
              const done = Promise.resolve().then(update)
              return { ready: done, finished: done, updateCallbackDone: done, skipTransition() {} }
            },
          })
          const target = readPage("target", "/target", () => {
            if (boundary) throw createError({ status: 404 })
            return "data"
          })
          target.error = async () => ({ default: "Boundary" })
          target.component = async () => ({
            default: "Target",
            meta: { head: { title: "Target" } },
            onEnter: () => note("enter"),
          })
          const { navigator } = setup(async () => routesAnswer({}), {
            app,
            routes: [page("index", "/"), target],
            route: {
              name: "index",
              path: "/",
              fullPath: "/",
              params: {},
              query: {},
              search: {},
              hash: "",
              meta: {},
              matched: [],
            },
            viewTransition: view,
            features: { viewTransitions },
            cssURL: async () => undefined,
            adapter: {
              update({ payload }) {
                note(payload.boundary ? "boundary" : "page")
                if (waits) return Promise.resolve().then(() => note("resolved"))
              },
            },
          })
          navigator.afterEach(() => note("afterEach"))
          await navigator.navigate("/target")
          const update = [name, ...(waits ? ["resolved"] : []), "head", "styles"]
          expect(calls).toEqual(
            boundary
              ? ["page:start", "page:error", ...update]
              : [
                  "page:start",
                  "page:data",
                  ...(view ? ["view", "page:view-transition:start"] : []),
                  ...update,
                  "page:finish",
                  "page:rendered",
                  "afterEach",
                  "enter",
                ],
          )
        }))
    }
  }
}
