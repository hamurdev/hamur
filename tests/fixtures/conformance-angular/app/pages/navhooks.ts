import { Component, effect, inject, PendingTasks } from "@angular/core"
import {
  Link,
  Outlet,
  onAfterNavigate,
  onBeforeNavigate,
  onNavigate,
  injectRoute,
  injectRouter,
} from "@hamur/adapter-angular"
import type { Navigation } from "@hamur/adapter-angular"

const log = (kind: string) => (navigation: Navigation) => {
  const target = window as { __navLog?: string[]; __navCancel?: boolean }
  ;(target.__navLog ??= []).push(`${kind}:${navigation.type}`)
  if (kind === "before" && target.__navCancel) navigation.cancel()
  if (kind === "before" && navigation.to?.query.wait)
    void navigation.complete.then(() => target.__navLog?.push("complete"))
}

const hold = () => (window as Window & { hold?: () => Promise<string> }).hold?.()

@Component({
  imports: [Link, Outlet],
  template: `<section>
    <h1>Hooks</h1>
    <button (click)="router.navigate('/navhooks?wait=1', {shallow: true})">Suspend</button>
    @if (route().query.wait === '2') { <p>Resumed</p> }
    <p><a hamurLink="/navhooks">Hooks home</a></p>
    <p><a hamurLink="/navhooks/b">Hooks B</a></p>
    <hamur-outlet />
  </section>`,
})
export default class Navhooks {
  readonly route = injectRoute()
  readonly router = injectRouter()
  readonly tasks = inject(PendingTasks)

  constructor() {
    effect(() => {
      if (this.route().query.wait === "1") {
        const done = this.tasks.add()
        void Promise.resolve(hold()).then(done)
      }
    })
    onBeforeNavigate(log("before"))
    onNavigate(log("navigate"))
    onAfterNavigate(log("after"))
  }
}
