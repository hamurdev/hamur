import { consumeAuthCode, createAuthCode, setUserSession } from "@hamur/auth/server"
import { sendMail } from "@hamur/mail/server"
import { after, createError, defineHandler } from "hamur/server"
import { byAddress, byVisitor } from "./code-limits.ts"
import { totpTicket } from "./totp.ts"
import { findUserByEmail, normalizeEmail } from "./users.ts"

export const requestSignInCode = defineHandler({
  route: "/auth/sign-in-code",
  method: "POST",
  middleware: [byVisitor, byAddress],
  async handler({ email }: { email: string }, { event }) {
    const address = normalizeEmail(email)
    const { id, code } = await createAuthCode(event, { purpose: "magic-link", data: { email: address } })
    after(event, async () => {
      if (await findUserByEmail(address))
        await sendMail({
          to: { address },
          subject: "Sign in",
          html: `<p>Your sign-in code is ${code}. Never share it.</p>`,
        })
    })
    return { id }
  },
})

export const signInWithCode = defineHandler({
  route: "/auth/sign-in-code/consume",
  method: "POST",
  async handler({ id, code }: { id: string; code: string }, { event }) {
    const { email } = await consumeAuthCode<{ email: string }>(event, { id, code, purpose: "magic-link" })
    const user = await findUserByEmail(email)
    if (!user) throw createError({ status: 400, message: "Invalid or expired code" })
    if (user.totpSecret) return { ticket: await totpTicket(user.id) }
    await setUserSession(event, { user: { id: user.id, name: user.name, role: user.role }, loggedInAt: Date.now() })
    return { next: "/account" }
  },
})
