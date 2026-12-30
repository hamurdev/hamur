import { defineConfig } from "hamur"
import { port } from "./port.ts"

export default defineConfig(() => ({
  framework: "html",
  devServer: {
    port,
    host: "0.0.0.0",
    open: "/docs",
    allowedHosts: [".ngrok.app"],
    warmup: ["/", "/pricing?plan=team"],
    watch: { poll: 300 },
    tasks: true,
    handlers: [{ route: "/__mock/", handler: "./dev/mock.ts" }],
  },
}))
