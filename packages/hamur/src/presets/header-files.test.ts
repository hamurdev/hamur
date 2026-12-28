import { expect, test } from "bun:test"
import { createApp } from "../../../../tests/utils/app.ts"
import { createContext } from "../build/context.ts"
import { resolveCsp } from "../config/defaults.ts"
import { vercelRoutes } from "./vercel-output.ts"
import { edgeOneRoutes } from "./edgeone-output.ts"
import { swaConfig } from "./azure-output.ts"

for (const policy of ["middleware", "nonce", "access", "ordinary"]) {
  test("public files retain cache headers alongside " + policy, async () => {
    const app = await createApp(policy === "middleware" ? { "middleware hello": "export default () => {}" } : {})
    try {
      const ctx = await createContext({ rootDir: app.root })
      const headers = { "cache-control": "public, max-age=31536000", "x-app": "yes" }
      const hamur = Object.assign(ctx, {
        publicFiles: ["fonts/a.woff2", "guide/index.html"],
        routeRules: {
          "/fonts/**": { headers },
          "/guide": { headers },
          "/private": { headers, ...(policy === "access" ? { ipRestriction: { allow: ["10.0.0.0/8"] } } : {}) },
          ...(policy === "access" ? { "/fonts/private/**": { ipRestriction: { allow: ["10.0.0.0/8"] } } } : {}),
        },
      })
      if (policy === "nonce")
        Object.assign(hamur, { options: { ...ctx.options, server: { ...ctx.options.server, csp: resolveCsp({}) } } })
      const platforms = {
        vercel: vercelRoutes(hamur),
        edge: edgeOneRoutes(hamur),
        azure: (await swaConfig(hamur)).config.routes,
      }
      for (const [name, routes] of Object.entries(platforms)) {
        const at = (path: string) =>
          (routes as Array<{ src?: string; route?: string; headers?: Record<string, string> }>).filter((r) =>
            r.src
              ? new RegExp(r.src).test(path)
              : r.route === path || (r.route?.endsWith("*") && path.startsWith(r.route.slice(0, -1))),
          )
        const cached = (path: string) => at(path).some((r) => r.headers?.["cache-control"] === headers["cache-control"])
        expect([name, cached("/private"), cached("/fonts/a.woff2"), cached("/guide")]).toEqual([
          name,
          false,
          true,
          true,
        ])
        expect(cached("/fonts/missing")).toBe(false)
      }
    } finally {
      await app.cleanup()
    }
  })
}

const cache = { "cache-control": "public, max-age=31536000" }
for (const check of ["missing file", "cache only", "budget", "alternatives", "browser path", "base home"]) {
  test("file cache rules respect " + check, async () => {
    const app = await createApp({ "middleware hello": "export default () => {}" })
    try {
      const ctx = await createContext({ rootDir: app.root })
      const headers = { ...cache, "x-app": "yes" }
      const hamur = Object.assign(ctx, {
        publicFiles: [
          "index.html",
          "fonts/a.woff2",
          "logo/a@+,=&:;$.png",
          ...Array.from({ length: 350 }, (_, i) => "images/logo-" + i + ".png"),
        ],
        routeRules: {
          "/": { headers },
          "/fonts/**": { headers: cache },
          "/images/**": { headers },
          "/logo/**": { headers },
          "/go": { redirect: "/next" },
        },
      })
      Object.assign(hamur, { options: { ...ctx.options, app: { ...ctx.options.app, baseURL: "/docs/" } } })
      const { config, warnings } = await swaConfig(hamur)
      const routes = config.routes as Array<{ route: string; headers?: Record<string, string>; redirect?: string }>
      const cached = (path: string) =>
        routes.some((r) => r.route === path && r.headers?.["cache-control"] === cache["cache-control"])
      if (check === "missing file") expect(cached("/docs/fonts/missing")).toBe(false)
      if (check === "cache only") expect(cached("/docs/fonts/a.woff2")).toBe(true)
      if (check === "budget") {
        expect(JSON.stringify(config, null, 2).length).toBeLessThan(20480)
        expect(warnings).toHaveLength(1)
        expect(warnings[0]).toMatch(/images.*\d+ bytes/)
        expect(routes.some((r) => r.route.startsWith("/docs/images/") && r.headers?.["cache-control"])).toBe(false)
        expect(routes.find((r) => r.route === "/docs/images/*")?.headers).toEqual({ "x-app": "yes" })
        expect(routes.find((r) => r.route === "/docs/go")?.redirect).toBeDefined()
      }
      const paths =
        check === "base home"
          ? ["/docs", "/docs/"]
          : check === "browser path"
            ? ["/docs/logo/a@+,=&:;$.png", "/docs/logo/a%40%2B%2C%3D%26%3A%3B%24.png"]
            : []
      for (const path of paths) expect(cached(path)).toBe(true)
      for (const [i, output] of [vercelRoutes(hamur), edgeOneRoutes(hamur)].entries()) {
        const sources = (output as { src: string; headers?: Record<string, string> }[])
          .filter((r) => r.headers?.["cache-control"] === cache["cache-control"])
          .map((r) => r.src)
        const matches = (path: string) => sources.some((src) => new RegExp(src).test(path))
        for (const path of paths) expect(matches(path)).toBe(true)
        if (check === "alternatives") {
          expect(sources.length).toBeLessThan(10)
          if (i === 0) expect(sources.every((src) => src.length <= 4096)).toBe(true)
          for (const path of hamur.publicFiles) expect(matches("/docs/" + path)).toBe(true)
          expect(matches("/docs/images/no.png")).toBe(false)
        }
      }
    } finally {
      await app.cleanup()
    }
  })
}
