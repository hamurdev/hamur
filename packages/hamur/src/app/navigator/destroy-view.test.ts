import { afterEach, beforeEach, expect, test } from "bun:test"
import * as viewTransitions from "../view-transition.ts"
import { install, routesAnswer, setup, testApp, uninstall } from "./test-helpers.ts"

beforeEach(install)
afterEach(() => uninstall())

test("destroy stops a committed navigation before the browser updates the view", async () => {
  const app = testApp()
  const calls: string[] = []
  app.hooks!.hook("page:finish", () => void calls.push("finish"))
  const started = Promise.withResolvers<void>()
  const gate = Promise.withResolvers<void>()
  Object.assign(document, {
    documentElement: { dataset: {} },
    startViewTransition(update: () => unknown) {
      started.resolve()
      const done = gate.promise.then(update)
      return { ready: done, finished: done, updateCallbackDone: done, skipTransition() {} }
    },
  })
  const { navigator } = setup(async () => routesAnswer({}), {
    app,
    viewTransition: true,
    features: { viewTransitions },
    adapter: { update: () => void calls.push("update") },
  })
  const going = navigator.navigate("/login")
  await started.promise
  expect(new URL(location.href).pathname).toBe("/login")
  navigator.destroy()
  gate.resolve()
  await going
  expect(calls).toEqual([])
})
