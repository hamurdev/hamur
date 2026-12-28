import { defineConfig, env } from "hamur"

export default defineConfig(() => ({
  framework: "react",
  preset: "node",
  routeRules: {
    "/": { prerender: true },
    "/admin/**": { ssr: false, noindex: true },
    "/blog/**": { swr: 600, headers: { "x-section": "blog" } },
    "/old-blog/**": { redirect: { to: "/blog/**", status: 301 } },
    "/api/**": { cors: true },
    "/legacy/**": { proxy: "https://legacy.example.com/**" },
    "/legacy/admin/**": { basicAuth: { username: "admin", password: env("ADMIN_PASSWORD") } },
  },
}))
