import { createNitroApp } from "#nitro/virtual/app"

export function createServer(middleware) {
  const app = createNitroApp()
  // Hamur validates paths after applying the platform's request rewrites.
  app.h3.config.allowMalformedURL = true
  app.h3["~middleware"].push(...middleware)
  return app.fetch
}
