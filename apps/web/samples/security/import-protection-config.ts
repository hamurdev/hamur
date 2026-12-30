import { defineConfig } from "hamur"

export default defineConfig(() => ({
  framework: "react",
  // Keep assets used by client middleware, browser stylesheets and workers outside server folders.
  build: { importProtection: { client: { deny: ["pg", "#hamur/internal-report", /^@internal\//] } } },
}))
