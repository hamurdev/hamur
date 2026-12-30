'use client'
import type { LiveAnnouncerState } from '@hamur/ui-core'
import { liveAnnouncerPrimitive, liveAnnouncerTags } from '@hamur/ui-dom/live-announcer'
import { createParts } from '../internals/primitive'
import type { BaseUIComponentProps } from '../internals/types'

const parts = createParts(liveAnnouncerPrimitive, liveAnnouncerTags)

/** A visually hidden `<div>` holding the polite and assertive regions `announce()` writes into. */
export function LiveAnnouncer(componentProps: LiveAnnouncer.Props) {
  return (
    <parts.Root {...componentProps}>
      <parts.Polite />
      <parts.Assertive />
    </parts.Root>
  )
}

export type { LiveAnnouncerState }

export interface LiveAnnouncerProps extends BaseUIComponentProps<'div', LiveAnnouncerState> {}

export namespace LiveAnnouncer {
  export type Props = LiveAnnouncerProps
  export type State = LiveAnnouncerState
}
