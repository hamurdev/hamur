import { createAuthCode, sendAuthLink } from "@hamur/auth/server"
import { after, defineHandler } from "hamur/server"
import { byAddress, byVisitor } from "./code-limits.ts"
import { findUserByEmail, normalizeEmail } from "./users.ts"

export const requestLinkAndCode = defineHandler({
  route: "/auth/sign-in",
  method: "POST",
  middleware: [byVisitor, byAddress],
  async handler({ email }: { email: string }, { event }) {
    const address = normalizeEmail(email)
    const purpose = "magic-link"
    const { id, code } = await createAuthCode(event, { purpose, data: { email: address } })
    after(event, async () => {
      const user = await findUserByEmail(address)
      if (user) await sendAuthLink(event, { purpose, email: address, data: user.id, next: "/account", code })
    })
    return { id }
  },
})
