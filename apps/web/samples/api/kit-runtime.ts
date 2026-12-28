import { addAppPlugin, addRouteMiddleware, addServer, createResolver, defineModule } from "hamur/kit"

export default defineModule({
  meta: { name: "runtime" },
  setup() {
    const { resolve } = createResolver(import.meta.url)
    // The door declares handler routes and routed middleware for browsers in dev.
    addServer(resolve("./runtime/server.ts"))
    addAppPlugin({ src: resolve("./runtime/app-plugin.ts"), mode: "client" })
    addRouteMiddleware({ path: resolve("./runtime/track.ts"), global: true })
  },
})
