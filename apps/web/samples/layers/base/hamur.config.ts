import { defineConfig } from "hamur"

export default defineConfig(() => ({
  name: "base",
  framework: "react",
  devServer: { port: 4100 },
  srcDir: "src",
}))
