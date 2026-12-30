import { consumeAuthCode, createAuthCode, setUserSession } from "@hamur/auth/server"
import { sendMail } from "@hamur/mail/server"
import { after, createError, defineHandler, std } from "hamur/server"
import { byAddress, byVisitor } from "./code-limits.ts"
import { emailInput } from "./email-input.ts"
import { totpTicket } from "./totp.ts"
import { findUserByEmail, normalizeEmail } from "./users.ts"

export const requestSignInCode = defineHandler({
  route: "/auth/sign-in-code",
  method: "POST",
  input: emailInput,
  middleware: [byVisitor, byAddress],
  async handler({ email }, { event }) {
    const address = normalizeEmail(email)
    const { id, code } = await createAuthCode(event, { purpose: "magic-link", data: { email: address } })
    after(event, async () => {
      const user = await findUserByEmail(address)
      if (!user) return
      try {
        await sendMail({
          to: { address: user.email.trim() },
          subject: "Sign in",
          html: `<p>Your sign-in code is ${code}. Never share it.</p>`,
        })
      } catch {
        throw new Error("The sign-in mail was not sent")
      }
    })
    return { id }
  },
})

export const signInWithCode = defineHandler({
  route: "/auth/sign-in-code/consume",
  method: "POST",
  input: std.object({ id: std.string({ min: 1, max: 4096 }), code: std.string({ min: 1, max: 254 }) }),
  async handler({ id, code }, { event }) {
    const { email } = await consumeAuthCode<{ email: string }>(event, { id, code, purpose: "magic-link" })
    const user = await findUserByEmail(email)
    if (!user) throw createError({ status: 400, message: "Invalid or expired code" })
    if (user.totpSecret) return { ticket: await totpTicket(user.id) }
    await setUserSession(event, { user: { id: user.id, name: user.name, role: user.role }, loggedInAt: Date.now() })
    return { next: "/account" }
  },
})
