import { consumeAuthToken, sendAuthLink, setUserSession } from "@hamur/auth/server"
import { after, createError, defineHandler } from "hamur/server"
import { attempts } from "./attempts.ts"
import { emailInput } from "./email-input.ts"
import { totpTicket } from "./totp.ts"
import { findUserByEmail } from "./users.ts"

const expired = () => createError({ status: 400, message: "Token expired or already used" })

export const requestSignInLink = defineHandler({
  route: "/auth/sign-in-link",
  method: "POST",
  input: emailInput,
  middleware: [attempts],
  handler({ email }, { event }) {
    after(event, async () => {
      const user = await findUserByEmail(email)
      if (user)
        await sendAuthLink(event, { purpose: "magic-link", email: user.email.trim(), data: user.id, next: "/account" })
    })
    return { sent: true }
  },
})

export const signInWithLink = defineHandler({
  route: "/auth/sign-in-link/consume",
  method: "POST",
  async handler({ token }: { token: string }, { event }) {
    const link = await consumeAuthToken<{ email: string; data: string; next?: string }>(event, token, "magic-link")
    const user = await findUserByEmail(link.email)
    if (!user || user.id !== link.data) throw expired()
    if (user.totpSecret) return { next: link.next ?? "/", ticket: await totpTicket(user.id) }
    await setUserSession(event, { user: { id: user.id, name: user.name, role: user.role }, loggedInAt: Date.now() })
    return { next: link.next ?? "/" }
  },
})
