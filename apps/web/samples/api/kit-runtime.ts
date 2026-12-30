import { addAppPlugin, addRouteMiddleware, addServer, createResolver, defineModule } from "hamur/kit"

export default defineModule({
  meta: { name: "runtime" },
  setup() {
    const { resolve } = createResolver(import.meta.url)
    // The door declares handler routes and routed middleware for browsers in dev. Dev controls still require dev access.
    addServer(resolve("./runtime/server.ts"))
    // On an island page this plugin selects the same key for the initial payload and late additions.
    addAppPlugin({ src: resolve("./runtime/app-plugin.ts"), mode: "client", payload: ["catalog"] })
    addRouteMiddleware({ path: resolve("./runtime/track.ts"), global: true })
  },
})
