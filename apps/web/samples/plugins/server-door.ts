import { createError, defineErrorHandler, defineRenderHandler, defineServer, definePlugin, noStore } from "hamur/server"

const logging = definePlugin(({ hooks, log }) => {
  hooks.hook("request", (event) => log.debug(`request ${event.url.pathname}`))
  hooks.hook("error", (error) => log.error(String(error)))
})

const caching = definePlugin(({ hooks }) => {
  hooks.hook("beforeResponse", (event, response) => {
    if (event.url.pathname === "/preview") noStore(event)
    if (event.url.pathname === "/news" && response.ok) response.headers.set("cache-control", "private, max-age=5")
  })
})

class MissingError extends Error {}

export default defineServer({
  plugins: [logging, caching],
  error: defineErrorHandler((error, _event, { next }) =>
    error instanceof MissingError ? next(createError({ status: 404 })) : undefined,
  ),
  render: defineRenderHandler(async (_event, { render }) => {
    const response = await render()
    response.headers.set("x-rendered-by", "hamur")
    return response
  }),
})
