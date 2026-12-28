import { defineConfig } from "hamur"
import image from "@hamur/image"

export default defineConfig(() => ({
  framework: "react",
  use: [
    image({
      format: ["webp"],
      quality: 75,
      // Set widths up to 16384 or omit the list for automatic screen and density sizes.
      widths: [320, 640, 960, 1280, 1920],
      // Vercel matches the host and path separately, so only /uploads/ and its contents match on the CMS host.
      domains: ["images.example.com", "*.photos.example.com", "https://cms.example.com/uploads/**"],
      alias: { "/cdn": "https://images.example.com/a" },
      presets: { avatar: { modifiers: { width: 64, height: 64, fit: "outside" } } },
    }),
  ],
}))
