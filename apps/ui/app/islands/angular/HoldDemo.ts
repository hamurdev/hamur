import { Component, Directive, input, output, signal } from '@angular/core'
import { injectPart, providePrimitive } from '@hamur/ui-angular/primitive'
import { hold } from '../../../../ui-examples/app/own/hold'

@Directive({
  selector: '[hold]',
  providers: [providePrimitive(hold)],
  host: {
    type: 'button',
    '[attr.disabled]': "part.attr('disabled')",
    '[attr.aria-description]': "part.attr('aria-description')",
    '[attr.data-holding]': "part.attr('data-holding')",
    '[attr.data-confirmed]': "part.attr('data-confirmed')",
  },
})
export class Hold {
  disabled = signal(false)
  duration = input(1200)
  confirm = output()
  part = injectPart(hold, 'root', this)
}

@Directive({
  selector: '[progress]',
  host: {
    '[attr.aria-hidden]': "part.attr('aria-hidden')",
    '[attr.data-progress]': "part.attr('data-progress')",
  },
})
export class Progress {
  part = injectPart(hold, 'progress', this)
}

@Component({
  selector: 'hold-demo',
  imports: [Hold, Progress],
  template: '<button hold>Delete<span progress></span></button>',
})
export default class Example {}
