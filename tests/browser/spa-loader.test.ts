import { afterAll, beforeAll, describe, expect } from "bun:test"
import { rm } from "node:fs/promises"
import { join } from "node:path"
import {
  browserDescribe,
  browserTest,
  dev,
  editFile,
  LIBRARIES,
  type Page,
  previewChanged,
  SERVER_TIMEOUT,
} from "./runner.ts"

const LOADER = '<div id="__hamur_loader"><p>Loading the app</p></div>'

const observeRemoval = (page: Page) =>
  page.session.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `
      const observer = new MutationObserver(records => {
        // Preact can reuse the loader element for the app and remove just its id.
        if (records.some(record => record.oldValue === "__hamur_loader" ||
          [...record.removedNodes].some(node => node.id === "__hamur_loader"))) {
          self.atRemoval = document.querySelector("#__hamur h1")?.textContent ?? ""
          observer.disconnect()
        }
      })
      observer.observe(document, { childList: true, subtree: true, attributeFilter: ["id"], attributeOldValue: true })
    `,
  })

browserDescribe("the SPA loading template", () => {
  for (const library of LIBRARIES) {
    for (const location of ["body", "within"] as const) {
      describe(`conformance-${library} · spaLoader.location "${location}"`, () => {
        let server: Awaited<ReturnType<typeof previewChanged>> | undefined
        beforeAll(async () => {
          server = await previewChanged(library, `spa-loader-${location}`, async (root) => {
            await Bun.write(join(root, "app/spa-loading-template.html"), "<p>Loading the app</p>")
            await editFile(root, "hamur.config.ts", (source) =>
              source
                .replace("app: {", `app: { spaLoader: { location: "${location}" },`)
                .replace("routeRules: {", 'routeRules: { "/about": { ssr: false },'),
            )
          })
        }, SERVER_TIMEOUT)
        afterAll(() => server?.stop())
        const target = {
          label: `${library}-spa-loader-${location}`,
          origin: () => server!.origin,
          output: () => server?.output() ?? "",
        }

        browserTest(
          "the shell holds the loader and the client removes it after the first mount",
          target,
          async (page) => {
            const html = await (await fetch(new URL("/about", server!.origin))).text()
            expect(html).toContain(
              location === "within"
                ? `<div id="__hamur">${LOADER}</div>`
                : `</div>${LOADER}<script type="application/json" id="__hamur_payload">`,
            )
            await observeRemoval(page)
            await page.goto("/about")
            await page.waitForPage("About", "/about")
            await page.waitFor(
              () => page.evaluate<boolean>(`document.getElementById("__hamur_loader") === null`),
              (gone) => gone,
              "the loader removed",
            )
            expect(await page.evaluate("self.atRemoval")).toBe("About")
            expect((await page.text()).split("\n")).not.toContain("Loading the app")
            expect(page.problems()).toEqual([])
          },
        )
      })
    }
  }
})

browserDescribe("React without an app wrapper in StrictMode", () => {
  let server: Awaited<ReturnType<typeof dev>>
  const target = { label: "react-spa", origin: () => server.origin, output: () => server.output() }
  beforeAll(async () => {
    server = await dev("react", async (root) => {
      await rm(join(root, "app/app.tsx"))
      await Bun.write(join(root, "app/spa-loading-template.html"), "<p>Loading the app</p>")
      await editFile(root, "hamur.config.ts", (source) =>
        source.replace("routeRules: {", 'routeRules: { "/client-error": { ssr: false }, "/wait": { ssr: false },'),
      )
      await editFile(root, "app/error.tsx", (source) =>
        source.replace("const route = useRoute()", "self.wait?.(); const route = useRoute()"),
      )
      await Bun.write(
        join(root, "app/pages/wait.tsx"),
        `
        export default function Page() {
          self.wait()
          return <h1>Ready</h1>
        }
      `,
      )
      await Bun.write(
        join(root, "app/plugins/order.client.ts"),
        `
        import { definePlugin } from "hamur/app"
        export default definePlugin(app => {
          self.order = []
          for (const hook of ["page:start", "app:adapter", "app:mounted", "page:finish"])
            app.hooks.hook(hook, () => { self.order.push(hook) })
        })
      `,
      )
      await Bun.write(
        join(root, "app/pages/order.tsx"),
        `
        import { useLayoutEffect, useEffect } from "react"
        export default function Page() {
          useLayoutEffect(() => { self.order.push("layout") }, [])
          useEffect(() => { self.order.push("effect") }, [])
          return <h1>Order</h1>
        }
      `,
      )
    })
  }, SERVER_TIMEOUT)
  afterAll(() => server?.stop())

  browserTest("hydration keeps both passes of the effects before app:mounted", target, async (page) => {
    await page.goto("/order")
    await page.waitFor(() => page.evaluate<boolean>('self.order.includes("page:finish")'), Boolean, "page:finish")
    expect(await page.evaluate("self.order")).toEqual([
      "page:start",
      "app:adapter",
      "layout",
      "effect",
      "layout",
      "effect",
      "app:mounted",
      "page:finish",
    ])
  })

  browserTest("a page without effects mounts without an animation frame", target, async (page) => {
    await observeRemoval(page)
    await page.session.send("Page.addScriptToEvaluateOnNewDocument", { source: "self.requestAnimationFrame = () => 0" })
    await page.session.send("Page.navigate", { url: new URL("/spa-rule", server.origin).href })
    await page.waitFor(() => page.evaluate<boolean>('self.order.includes("page:finish")'), Boolean, "page:finish")
    expect(await page.evaluate("self.atRemoval")).toBe("SPA rule")
    expect(await page.evaluate("self.order")).toEqual(["page:start", "app:adapter", "app:mounted", "page:finish"])
  })

  for (const [path, heading] of [
    ["/wait", "Ready"],
    ["/client-error", "Conformance error page"],
  ] as const) {
    browserTest(`the loader stays while ${heading} suspends`, target, async (page) => {
      await observeRemoval(page)
      await page.session.send("Page.addScriptToEvaluateOnNewDocument", {
        source: `
          const gate = new Promise(resolve => {
            self.release = () => { self.wait = () => {}; resolve() }
          })
          self.wait = () => { self.waiting = true; throw gate }
        `,
      })
      await page.goto(path)
      await page.waitFor(() => page.evaluate<boolean>("self.waiting"), Boolean, "the page to suspend")
      expect(await page.evaluate('document.getElementById("__hamur_loader")?.textContent')).toBe("Loading the app")
      await page.evaluate("self.release()")
      await page.waitForPage(heading, path)
      await page.waitFor(() => page.evaluate<string>("self.atRemoval"), Boolean, "the loader removed")
      expect(await page.evaluate("self.atRemoval")).toBe(heading)
    })
  }

  browserTest("a throw on mount hands the loader over to the error page", target, async (page) => {
    await observeRemoval(page)
    await page.goto("/client-error")
    await page.waitForText("500 client kaboom")
    expect(await page.evaluate("self.atRemoval")).toBe("Conformance error page")
  })
})
