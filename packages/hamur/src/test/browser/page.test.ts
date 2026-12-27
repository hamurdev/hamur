import { expect, test } from "bun:test"
import { createApp } from "../../../../../tests/utils/app.ts"
import { resolveSetup, startTestApp } from "../setup.ts"
import { hasBrowser } from "./find.ts"
import { closeBrowsers, createPage } from "./page.ts"

test.skipIf(!hasBrowser("cdp"))(
  "a scoped app hydrates with its own history key in a fresh tab",
  async () => {
    const app = await createApp({ "app/pages/index.ts": 'export default () => "shop"' })
    try {
      const started = await startTestApp(
        resolveSetup({ rootDir: app.root, browser: true, overrides: { appId: "shop" } }),
      )
      try {
        const page = await createPage(started.served.origin, { backend: "cdp", wait: "load" })
        expect(await page.evaluate("Boolean(history.state?.shopKey)")).toBe(true)
        expect(await page.evaluate("history.state?.hamurKey")).toBeUndefined()
        await page.goto("/", { wait: "hydration" })
      } finally {
        await closeBrowsers()
        await started.close()
      }
    } finally {
      await app.cleanup()
    }
  },
  30000,
)
