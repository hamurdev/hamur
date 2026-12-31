import { Component } from "@angular/core"
import { injectAsyncData } from "../../../src/index.ts"

@Component({ template: `<p>{{ entry.status() }} {{ entry.value() }}</p>` })
export default class Refresh {
  private runs = 0
  readonly entry = injectAsyncData("k", async () => {
    const run = ++this.runs
    await new Promise((done) => setTimeout(done, run === 1 ? 30 : 10))
    return `v${run}`
  })

  constructor() {
    void this.entry.refresh()
  }
}
