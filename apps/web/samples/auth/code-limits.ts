import { defineMiddleware, rateLimit } from "hamur/server"
import { normalizeEmail } from "./users.ts"

export const byVisitor = defineMiddleware({ server: rateLimit({ limit: 5, window: 900 }) })
export const byAddress = defineMiddleware({
  server: rateLimit({
    limit: 20,
    window: 86_400,
    key: ({ input }) => {
      const email = (input as { email?: unknown } | null)?.email
      return typeof email === "string" ? normalizeEmail(email) : ""
    },
  }),
})
