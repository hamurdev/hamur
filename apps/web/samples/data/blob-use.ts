import { defineHandler } from "hamur/server"
import { useBlob } from "@hamur/blob/server"

export const report = defineHandler({
  route: "/api/report",
  method: "POST",
  async handler() {
    const blob = useBlob()
    const stored = await blob.put("reports/2026/summary.txt", "All good", { customMetadata: { author: "ada" } })
    const head = await blob.head(stored.pathname)
    const page = await blob.list({ prefix: "reports/", folded: true, limit: 100 })
    const next = page.cursor
      ? await blob.list({ prefix: "reports/", folded: true, limit: 100, cursor: page.cursor })
      : undefined
    const old = "reports/2025/old.txt"
    await blob.delete(old)
    // The metadata determines visibility while the file store retries pending byte removals.
    const removed = (await blob.head(old)) === undefined
    return { removed, nextFolders: next?.folders, size: head?.size, folders: page.folders, count: page.blobs.length }
  },
})
