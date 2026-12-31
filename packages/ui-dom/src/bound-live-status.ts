import { getLiveRegionProps } from '@hamur/ui-core/live-announcer'
import { styleToString } from '@hamur/ui-core/props'
import { visuallyHidden } from '@hamur/ui-utils/visuallyHidden'
import { LiveStatus } from './live-status'

/** Static attributes for a widget's built-in status slot. */
export const liveStatusAttributes = {
  .../* @__PURE__ */ (getLiveRegionProps('polite') as Record<string, string>),
  'aria-atomic': 'true',
  style: /* @__PURE__ */ styleToString(visuallyHidden as Record<string, unknown>),
}

/** A widget with a bound Status slot can reuse a node before its old binding is released. */
export class BoundLiveStatus extends LiveStatus {
  #version = 0

  bind(element: HTMLElement) {
    const version = ++this.#version
    this.setStatusElement(element)
    return () => {
      if (version === this.#version) this.setStatusElement(null)
    }
  }
}
