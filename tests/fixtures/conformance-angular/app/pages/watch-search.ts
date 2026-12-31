import { Component, signal } from "@angular/core"
import { injectAsyncData } from "@hamur/adapter-angular"

@Component({
  template: `<main>
    <button (click)="search()">Search again</button>
    <button (click)="order.set(2)">Refresh filters</button>
    <p>{{ result.value() }}</p>
    <button (click)="append()">Append in place</button>
    <button (click)="items.set([2])">Replace items</button>
    <button (click)="key.set('next')">Change key</button>
    <p>List reads {{ listReads() }}</p>
    <p>Length reads {{ lengthReads() }}</p>
    <p>Deferred reads {{ deferredReads() }}</p>
  </main>`,
})
export default class Search {
  private calls = 0
  readonly term = signal("a")
  readonly order = signal(0)
  readonly list = signal([1], { equal: () => false })
  readonly items = signal([1])
  readonly key = signal("initial")
  readonly listReads = signal(0)
  readonly lengthReads = signal(0)
  readonly deferredReads = signal(0)
  constructor() {
    injectAsyncData("list", async () => this.listReads.update((n) => n + 1), { immediate: false, watch: [this.list] })
    injectAsyncData("length", async () => this.lengthReads.update((n) => n + 1), {
      immediate: false,
      watch: [() => this.items().length],
    })
    injectAsyncData(this.key, async () => this.deferredReads.update((n) => n + 1), {
      immediate: false,
      watch: [() => ({ page: this.order() })],
    })
  }

  append() {
    this.list().push(2)
    this.list.set(this.list())
  }

  readonly result = injectAsyncData(
    () => "search:" + this.term(),
    async () => this.term() + ++this.calls,
    { watch: [this.order] },
  )

  search() {
    this.order.set(1)
    this.term.set("b")
  }
}
