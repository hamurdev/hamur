import { defineHandler, html, serveStatic, unsafeHTML, useStorage } from "hamur/server"

export const uploads = defineHandler({
  route: "/uploads/**:path",
  method: "*",
  raw: true,
  handler(_, { event }) {
    const files = useStorage("uploads")
    event.response.headers.set("Cache-Control", "private, max-age=60")
    event.response.headers.set("X-Source", "uploads")
    return serveStatic(event, {
      async getMeta(id) {
        if (!(await files.hasItem(id))) return undefined
        const meta = await files.getMeta(id)
        return { ...meta, mtime: meta.mtime?.getTime() }
      },
      async getContents(id) {
        return (await files.getItemRaw(id))!
      },
      fallthrough: false,
    })
  },
})

export const welcome = defineHandler({
  route: "/welcome",
  method: "GET",
  raw: true,
  handler() {
    const name = "<Ada>"
    const items = ["one", "two & three"].map((item) => html`<li>${item}</li>`)
    return html`<h1>Hello ${name}</h1><ul>${items}</ul>${unsafeHTML("<hr>")}`
  },
})
