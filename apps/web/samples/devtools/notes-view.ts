import { defineDevtoolsApp } from "hamur/app"

export default defineDevtoolsApp({
  async init(canvas, ctx) {
    // In a detached panel ctx.page belongs to the opening tab. The notes RPC also works without a page.
    canvas.style.color = "var(--fg)"
    const input = document.createElement("input")
    const add = Object.assign(document.createElement("button"), { textContent: "Add" })
    const list = document.createElement("ul")
    canvas.append(input, add, list)

    const draw = async () => {
      const notes = await ctx.rpc<string[]>("notes:list")
      list.replaceChildren(...notes.map((text) => Object.assign(document.createElement("li"), { textContent: text })))
      ctx.setBadge(String(notes.length))
    }

    add.onclick = async () => {
      await ctx.rpc("notes:add", { text: input.value })
      input.value = ""
    }

    const stop = ctx.on("notes:changed", draw)
    await draw()
    return stop
  },
})
