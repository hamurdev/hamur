import { defineConfig } from "hamur"

export default defineConfig(() => ({
  framework: "react",
  routeRules: {
    "/api/public/**": { cors: true },
    "/api/**": { cors: { origin: "https://app.example.com", credentials: true, maxAge: 600 } },
  },
}))
