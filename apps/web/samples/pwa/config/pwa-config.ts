import { defineConfig } from "hamur"
import pwa from "@hamur/pwa"

export default defineConfig(() => ({
  framework: "react",
  use: [
    pwa({
      registerType: "prompt",
      // With sizes: [96], a 96 × 96 maskable source and a 180 × 180 plain source suffice.
      icons: { source: "app/pwa-icon.png", maskable: "app/pwa-maskable.png", sizes: [192, 512], apple: true },
    }),
  ],
  app: {
    manifest: { name: "Todo", short_name: "Todo", theme_color: "#102030", background_color: "#ffffff" },
  },
  serviceWorker: { generate: "precache" },
}))
