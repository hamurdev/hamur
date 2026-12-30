import { defineMiddleware, rateLimit } from "hamur/server"
import { emailKey } from "./email-input.ts"

export const byVisitor = defineMiddleware({ server: rateLimit({ limit: 5, window: 900 }) })
export const byAddress = defineMiddleware({
  server: rateLimit({
    limit: 20,
    window: 86_400,
    key: ({ input }) => emailKey(input),
  }),
})
