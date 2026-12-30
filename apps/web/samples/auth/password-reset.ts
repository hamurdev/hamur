import { consumeAuthToken, sendAuthLink } from "@hamur/auth/server"
import { after, createError, defineHandler, hashPassword } from "hamur/server"
import { attempts } from "./attempts.ts"
import { emailInput } from "./email-input.ts"
import { findUserByEmail, savePasswordHash } from "./users.ts"

const expired = () => createError({ status: 400, message: "Token expired or already used" })

const stamp = (passwordHash = "") => passwordHash.slice(-16)

export const requestReset = defineHandler({
  route: "/auth/reset/send",
  method: "POST",
  input: emailInput,
  middleware: [attempts],
  handler({ email }, { event }) {
    after(event, async () => {
      const user = await findUserByEmail(email)
      if (user)
        await sendAuthLink(event, {
          purpose: "password-reset",
          email: user.email.trim(),
          data: stamp(user.passwordHash),
        })
    })
    return { sent: true }
  },
})

export const resetPassword = defineHandler({
  route: "/auth/reset",
  method: "POST",
  async handler({ token, password }: { token: string; password: string }, { event }) {
    if (password.length < 12) throw createError({ status: 400, message: "Use at least 12 characters" })
    const link = await consumeAuthToken<{ email: string; data: string }>(event, token, "password-reset")
    const user = await findUserByEmail(link.email)
    const previous = user?.passwordHash
    if (!user || stamp(previous) !== link.data) throw expired()
    if (!(await savePasswordHash(user.id, previous, await hashPassword(password)))) throw expired()
    return { changed: true }
  },
})
