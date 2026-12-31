import { Component, signal } from "@angular/core"
import { Form, injectAction } from "@hamur/adapter-angular"
import { saveSubmit } from "#server"

@Component({
  imports: [Form],
  template: `<main>
    <h1>Submit</h1>
    <button type="button" (click)="save.run({ title: 'json' })">Submit JSON</button>
    <p>Saved: {{ save.state()?.saved ?? "none" }}</p>
    <button (click)="switched.set(true)">Switch actions</button>
    <form [hamurForm]="switched() ? '/about' : saveSubmit">
      <button>Follow action</button>
    </form>
    <form [hamurForm]="switched() ? saveSubmit : '/about'">
      <input type="hidden" name="title" value="form" />
      <button>Save action</button>
    </form>
  </main>`,
})
export default class Submit {
  readonly switched = signal(false)
  readonly saveSubmit = saveSubmit
  readonly save = injectAction(saveSubmit)
}
