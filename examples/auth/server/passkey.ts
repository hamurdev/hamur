import { getUserSession, setUserSession, webAuthnAuthenticate, webAuthnRegister } from "@hamur/auth/server"
import { createError, defineHandler, type HamurEvent } from "hamur/server"
import { findByHandle, findById, findByName, findCredential, save, saveCredential } from "./users.ts"

const handles = new WeakMap<HamurEvent, string>()

export const passkeyRegister = defineHandler({
  route: "/auth/passkey/register",
  method: "POST",
  raw: true,
  handler: webAuthnRegister({
    async validateUser({ userName }, event) {
      const { user } = await getUserSession(event)
      if (user) {
        const account = await findById(user.id)
        if (!account) throw createError({ status: 401, message: "Account removed" })
        handles.set(event, account.handle)
      } else if (await findByName(userName)) {
        throw createError({ status: 401, message: "Sign in to add a passkey" })
      }
    },
    getUserHandle: async (event) => handles.get(event),
    async onSuccess(event, { credential, user }) {
      await saveCredential(credential)
      const existing = await findByHandle(user.userHandle)
      const account = existing ?? {
        id: `passkey:${user.userHandle}`,
        name: user.userName,
        email: `${user.userHandle}@users.invalid`,
        handle: user.userHandle,
      }
      if (!existing) await save(account)
      await setUserSession(event, { user: { id: account.id, name: account.name } })
    },
  }),
})

export const passkeyLogin = defineHandler({
  route: "/auth/passkey/login",
  method: "POST",
  raw: true,
  handler: webAuthnAuthenticate({
    getCredential: (_event, id) => findCredential(id),
    async onSuccess(event, { credential, counter, backedUp }) {
      Object.assign(credential, { counter, backedUp })
      const account = await findByHandle(credential.userHandle)
      if (!account) throw createError({ status: 401, message: "Unknown passkey" })
      await setUserSession(event, { user: { id: account.id, name: account.name } })
    },
  }),
})
