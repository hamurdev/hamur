import { requireAccessToken } from "@hamur/auth/middleware"
import { cmsEntry } from "@hamur/cms/server"
import { defineHandler } from "hamur/server"

export const importPost = defineHandler({
  route: "/api/import",
  method: "POST",
  middleware: [requireAccessToken],
  handler: async (_, { event }) => {
    const posts = cmsEntry(event, "posts")
    // Omit optional fields to leave them unset when the editor opens the entry.
    const { id, version } = await posts.create({ path: "/imported", data: { title: "Imported" } })
    return posts.publish(id, { version })
  },
})
