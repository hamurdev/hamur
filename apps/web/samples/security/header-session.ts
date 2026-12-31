import { defineHandler, useSession } from "hamur/server"

export const token = defineHandler({
  route: "/api/token",
  method: "POST",
  async handler({ name }: { name: string }, { event }) {
    const session = await useSession<{ user?: string }>(event, { header: "x-session", maxAge: 60 * 60 })
    // The response carries x-session and Cache-Control: private, no-store, with no CDN lifetime.
    await session.update({ user: name })
    return { ok: true }
  },
})
