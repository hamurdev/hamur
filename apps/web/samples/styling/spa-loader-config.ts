import { defineConfig } from "hamur"

export default defineConfig(() => ({
  framework: "react",
  ssr: false,
  app: {
    spaLoadingTemplate: "app/spa-loading-template.html",
    // Keep the status visible beside the root until React commits the page.
    spaLoader: { tag: "div", attrs: { role: "status", "aria-label": "Loading" }, location: "body" },
  },
}))
