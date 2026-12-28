import { defineConfig } from "hamur"
import image from "@hamur/image"
import blob from "@hamur/blob"

export default defineConfig(() => ({
  framework: "react",
  use: [
    image({
      provider: "cloudinary",
      providers: {
        cloudinary: { options: { cloudName: "demo" } },
        imgproxy: { options: { origin: "https://imgproxy.example.com" } },
      },
      sources: { blob: { prefix: "/blob/" } },
    }),
    blob(),
  ],
}))
