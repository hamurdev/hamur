import { expect } from "bun:test"
import { browserDescribe, browserTest, eachPreview, type Page } from "./runner.ts"

const navLog = (page: Page) => page.evaluate<string[]>(`window.__navLog ?? []`)
const waitForLog = (page: Page, expected: string[]) =>
  page.waitFor(
    () => navLog(page),
    (log) => JSON.stringify(log) === JSON.stringify(expected),
    JSON.stringify(expected),
  )

browserDescribe("navigation hooks", () => {
  eachPreview((library, target) => {
    if (["react", "vue", "solid", "angular"].includes(library))
      browserTest(
        "replaceState during a suspended page lets the shallow navigation complete once",
        target,
        async (page) => {
          await page.goto("/navhooks")
          await waitForLog(page, ["after:enter"])
          await page.evaluate(`(() => {
          const gate = Promise.withResolvers()
          window.hold = () => { window.waiting = true; return gate.promise }
          window.release = () => gate.resolve("Released")
        })()`)
          await page.click("Suspend")
          await page.waitFor(() => page.evaluate("!!window.waiting"), Boolean, "suspended page")
          await page.evaluate('history.replaceState(null, "", "/navhooks?wait=2")')
          await page.waitForText("Resumed")
          await page.evaluate("window.release()")
          await page.settle()
          expect((await navLog(page)).filter((line) => line === "complete")).toHaveLength(1)
          expect(page.documents).toHaveLength(1)
          expect(page.problems()).toEqual([])
        },
      )

    browserTest(
      "onAfterNavigate runs once on hydration with enter, then each hook once per navigation",
      target,
      async (page) => {
        await page.goto("/navhooks")
        await page.waitForText("Hooks home")
        await waitForLog(page, ["after:enter"])

        await page.click("Hooks B")
        await page.waitForPage("Hooks", "/navhooks/b")
        await page.waitForText("Hooks child B")
        await waitForLog(page, ["after:enter", "before:link", "navigate:link", "after:link"])

        await page.back()
        await page.waitFor(
          () => page.path(),
          (path) => path === "/navhooks",
          "/navhooks",
        )
        await waitForLog(page, [
          "after:enter",
          "before:link",
          "navigate:link",
          "after:link",
          "before:popstate",
          "navigate:popstate",
          "after:popstate",
        ])
        await Bun.sleep(200)
        expect((await navLog(page)).filter((line) => line === "after:enter")).toHaveLength(1)
        expect(page.documents).toHaveLength(1)
        expect(page.problems()).toEqual([])
      },
    )

    browserTest("cancel() in onBeforeNavigate keeps the URL and the page", target, async (page) => {
      await page.goto("/navhooks")
      await waitForLog(page, ["after:enter"])
      await page.evaluate(`window.__navCancel = true`)
      await page.click("Hooks B")
      await waitForLog(page, ["after:enter", "before:link"])
      await Bun.sleep(300)
      expect(await page.path()).toBe("/navhooks")
      expect(await page.text()).not.toContain("Hooks child B")
      expect(await navLog(page)).toEqual(["after:enter", "before:link"])

      await page.evaluate(`window.__navCancel = false`)
      await page.click("Hooks B")
      await page.waitForPage("Hooks", "/navhooks/b")
      await page.waitForText("Hooks child B")
      expect(page.documents).toHaveLength(1)
      expect(page.problems()).toEqual([])
    })
  })
})
