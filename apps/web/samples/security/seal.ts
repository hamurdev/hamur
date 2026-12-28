import { createError, defineHandler, seal, unseal, useSiteConfig } from "hamur/server"

interface Invite {
  email: string
  team: string
}

export const invite = defineHandler({
  method: "POST",
  async handler({ email, team }: Invite, { event }) {
    const site = useSiteConfig(event)
    const token = await seal({ email, team }, { purpose: `invite:${site.tenant}`, ttl: 60 * 60 * 24 * 3 })
    return { link: `${site.url ?? "https://app.example"}/join?token=${token}` }
  },
})

export const join = defineHandler({
  method: "POST",
  async handler({ token }: { token: string }, { event }) {
    const invite = await unseal<Invite>(token, { purpose: `invite:${useSiteConfig(event).tenant}` })
    if (!invite) throw createError({ status: 400, message: "This invite has expired" })
    return { team: invite.team }
  },
})
