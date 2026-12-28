import { createAuthCode, sendAuthLink } from "@hamur/auth/server"
import { after, defineHandler } from "hamur/server"
import { byAddress, byVisitor } from "./code-limits.ts"
import { emailInput } from "./email-input.ts"
import { findUserByEmail, normalizeEmail } from "./users.ts"

export const requestLinkAndCode = defineHandler({
  route: "/auth/sign-in",
  method: "POST",
  input: emailInput,
  middleware: [byVisitor, byAddress],
  async handler({ email }, { event }) {
    const address = normalizeEmail(email)
    const purpose = "magic-link"
    const { id, code } = await createAuthCode(event, { purpose, data: { email: address } })
    after(event, async () => {
      const user = await findUserByEmail(address)
      if (user) await sendAuthLink(event, { purpose, email: user.email.trim(), data: user.id, next: "/account", code })
    })
    return { id }
  },
})
