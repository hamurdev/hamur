import type { AdapterClientEntry } from "hamur/adapter"

export function logMount(adapter: AdapterClientEntry): AdapterClientEntry {
  return {
    ...adapter,
    async mount(ctx) {
      await adapter.mount(ctx)
      console.log("mounted", ctx.route.fullPath, ctx.tree.components.length)
    },
  }
}
