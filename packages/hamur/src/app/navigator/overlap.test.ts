import { afterEach, beforeEach, expect, test } from "bun:test"
import { install, quiet, routesAnswer, setup, settle, testApp, uninstall } from "./test-helpers.ts"

beforeEach(install)
afterEach(() => uninstall())

for (const rejects of [false, true])
  test(`refreshes during an overlapped shallow navigation and the next one when the first update ${rejects ? "rejects" : "resolves"}`, () =>
    quiet(async () => {
      const gate = Promise.withResolvers<void>()
      const first = Promise.withResolvers<void>()
      const second = Promise.withResolvers<void>()
      const next = Promise.withResolvers<void>()
      const finish = Promise.withResolvers<void>()
      let holding = false
      let updates = 0
      const app = testApp()
      const store = app.asyncData!
      const requests: string[] = []
      let mounted = ""
      store.onRefresh("current", () => store.refresh(mounted))
      const { navigator } = setup(async () => routesAnswer({}), {
        app,
        adapter: {
          update({ route }) {
            if (mounted !== route.name) {
              mounted = route.name
              store.fetch(mounted, async () => requests.push(route.name))
            }
            if (!holding) return
            if (route.name === "login") {
              next.resolve()
              return finish.promise
            }
            if (++updates === 1) {
              first.resolve()
              return gate.promise
            }
            second.resolve()
          },
        },
      })
      await navigator.navigate("/plain")
      requests.length = 0
      holding = true
      const going = navigator.navigate("/plain?tab=2", { shallow: true })
      await first.promise
      navigator.replaceState("", { a: 1 })
      await second.promise
      await navigator.refresh()
      if (rejects) gate.reject(new Error("late"))
      else gate.resolve()
      await going
      await settle()
      const count = requests.length
      const following = navigator.navigate("/login")
      await next.promise
      await navigator.refresh()
      finish.resolve()
      await following
      await settle()
      expect([count, requests.length - count]).toEqual([1, 2])
    }))
