import { defineConfig } from "hamur"

export default defineConfig(() => ({
  framework: "react",
  routeRules: {
    "/blog/**": { swr: 600 },
    "/prices": { cache: { maxAge: 60, swr: false, statusHeader: true, varies: ["accept-language"] } },
    "/account/**": { cache: false },
  },
}))
