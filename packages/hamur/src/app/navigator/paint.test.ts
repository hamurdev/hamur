import { afterEach, beforeEach, expect, test } from "bun:test"
import { createError, setErrorStore, showError } from "../error.ts"
import * as viewTransitions from "../view-transition.ts"
import {
  assigned,
  entry,
  install,
  page,
  pop,
  quiet,
  routesAnswer,
  setup,
  settle,
  testApp,
  uninstall,
} from "./test-helpers.ts"

beforeEach(install)
afterEach(() => uninstall())

for (const refresh of [false, true])
  for (const change of ["replaceState", "pushState", "history"] as const)
    for (const rejects of [false, true]) {
      test(`${refresh ? "refresh" : "shallow"} finishes after ${change} when the first update ${rejects ? "rejects" : "resolves"}`, () =>
        quiet(async () => {
          const app = testApp()
          const target = page("plain", "/plain")
          target.component = async () => ({ default: "Plain", meta: { head: { title: "Plain" } } })
          const gate = Promise.withResolvers<void>()
          const first = Promise.withResolvers<void>()
          const second = Promise.withResolvers<void>()
          let updates = 0
          const { navigator } = setup(async () => routesAnswer({}), {
            app,
            routes: [page("index", "/"), target],
            adapter: {
              update() {
                if (++updates === 2) {
                  first.resolve()
                  return gate.promise
                }
                if (updates === 3) second.resolve()
              },
            },
          })
          await navigator.navigate("/plain")
          const events: string[] = []
          app.head.apply = () => void events.push("head")
          app.hooks!.hook("page:finish", (_, info) => void events.push(String(info?.action)))
          navigator.onBeforeNavigate(({ complete }) => {
            void complete.then(
              () => events.push("complete"),
              () => events.push("rejected"),
            )
          })
          app.hooks!.hook("app:error", (error) => void events.push(error.message))
          globalThis.reportError = (error: Error) => void events.push("log " + error.message)
          const pending = refresh ? navigator.refresh() : navigator.navigate("/plain?tab=2", { shallow: true })
          await first.promise
          if (change === "history") history.replaceState(null, "", "/plain?tab=3")
          else navigator[change]("", { a: 1 })
          await second.promise
          await settle()
          if (rejects) gate.reject(new Error("late"))
          else gate.resolve()
          await pending
          await settle()
          expect(events).toEqual([
            "head",
            ...(rejects ? ["late", "log late"] : []),
            "head",
            refresh ? "refresh" : "complete",
          ])
          expect(updates).toBe(3)
          expect(assigned).toEqual([])
        }))
    }

for (const kind of ["shallow", "refresh"]) {
  test(`a late ${kind} failure is reported while the next navigation waits and then cancels`, () =>
    quiet(async () => {
      const app = testApp()
      const events: string[] = []
      app.hooks!.hook("app:error", (error) => void events.push(error.message))
      const gate = Promise.withResolvers<void>()
      const started = Promise.withResolvers<void>()
      const blocked = Promise.withResolvers<void>()
      const cancel = Promise.withResolvers<boolean>()
      let hold = false
      const { navigator } = setup(async () => routesAnswer({}), {
        app,
        errorPage: "E",
        adapter: {
          update({ route }) {
            events.push(route.name)
            if (hold && route.name === "plain") {
              started.resolve()
              return gate.promise
            }
          },
        },
      })
      await navigator.navigate("/plain")
      events.length = 0
      hold = true
      const pending = kind === "shallow" ? navigator.navigate("/plain?tab=2", { shallow: true }) : navigator.refresh()
      await started.promise
      navigator.block(() => {
        blocked.resolve()
        return cancel.promise
      })
      const next = navigator.navigate("/login")
      await blocked.promise
      globalThis.reportError = (error: Error) => void events.push("log " + error.message)
      gate.reject(new Error("late"))
      await pending
      cancel.resolve(true)
      await next
      expect(events).toEqual(["plain", "late", "log late"])
      expect(navigator.currentRoute.name).toBe("plain")
      expect(assigned).toEqual([])
    }))

  for (const outcome of ["resolves", "rejects"]) {
    test(`a ${kind} update that ${outcome} after another page painted leaves that page alone`, () =>
      quiet(async () => {
        const app = testApp()
        const events: string[] = []
        app.hooks!.hook("app:error", () => void events.push("error"))
        app.hooks!.hook("page:finish", (route) => void events.push("finish " + route.name))
        const started = Promise.withResolvers<void>()
        const gate = Promise.withResolvers<void>()
        let hold = false
        const { navigator } = setup(async () => routesAnswer({}), {
          app,
          errorPage: "E",
          adapter: {
            update({ route }) {
              events.push(route.name)
              if (hold && route.name === "plain") {
                started.resolve()
                return gate.promise
              }
            },
          },
        })
        await navigator.navigate("/plain")
        events.length = 0
        hold = true
        const pending = kind === "shallow" ? navigator.navigate("/plain?tab=2", { shallow: true }) : navigator.refresh()
        await started.promise
        await navigator.navigate("/login")
        if (outcome === "rejects") gate.reject(new Error("late"))
        else gate.resolve()
        await pending
        expect(events).toEqual(["plain", "login", "finish login"])
        expect(navigator.currentRoute.name).toBe("login")
        expect(location.href).toBe("http://localhost/login")
        expect(assigned).toEqual([])
      }))
  }
}

test("a shallow update shows the error page even if the adapter catches showError", async () => {
  const app = testApp()
  const events: string[] = []
  app.hooks!.hook("app:error", (error) => void events.push(error.message))
  const { navigator } = setup(async () => routesAnswer({}), {
    app,
    errorPage: "E",
    adapter: {
      update({ route }) {
        events.push(route.name)
        if (route.query.tab && route.name === "plain") {
          try {
            showError(createError({ status: 404, message: "Missing tab" }))
          } catch {}
        }
      },
    },
  })
  setErrorStore(app.error)
  await navigator.navigate("/plain")
  await navigator.navigate("/plain?tab=2", { shallow: true })
  expect(events).toEqual(["plain", "plain", "Missing tab", "error"])
  expect(app.error!.get()?.status).toBe(404)
  expect(location.href).toBe("http://localhost/plain?tab=2")
})

test("a view transition does not retry a shallow update that threw on back", () =>
  quiet(async () => {
    let back = false
    const calls: string[] = []
    const { navigator } = setup(async () => routesAnswer({}), {
      errorPage: "E",
      viewTransition: true,
      features: { viewTransitions },
      adapter: {
        update({ route }) {
          calls.push(route.name)
          if (back && route.name === "plain") throw new Error("failed")
        },
      },
    })
    await navigator.navigate("/plain")
    const first = entry()
    await navigator.navigate("/plain?tab=2", { shallow: true })
    calls.length = 0
    const finished = Promise.withResolvers<void>()
    Object.assign(document, {
      documentElement: { dataset: {} },
      startViewTransition(update: () => unknown) {
        const done = Promise.resolve().then(update)
        void done.catch(() => {}).then(() => finished.resolve())
        return { ready: done, finished: done, updateCallbackDone: done, skipTransition() {} }
      },
    })
    back = true
    pop("/plain", first)
    await finished.promise
    await Bun.sleep(0)
    expect(calls).toEqual(["plain", "error"])
  }))
