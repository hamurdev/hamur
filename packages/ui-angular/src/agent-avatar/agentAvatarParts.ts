import { ElementRef, inject } from '@angular/core'
import { agentAvatarPrimitive } from '@hamur/ui-dom/agent-avatar'
import { useBlankLabelFallback } from '@hamur/ui-dom/blank-label-fallback'
import { injectRoot } from '../internals/primitive'
import type { PartHooks } from '../internals/primitive'
import { injectAddedPart } from '../live-announcer/addedPart'

const statuses = new WeakMap<HTMLElement, HTMLElement>()

export function injectAgentAvatarRoot(owner: { ariaLabelledBy(): string | undefined }): PartHooks {
  const root = injectRoot(agentAvatarPrimitive)
  const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement
  statuses.set(host, injectAddedPart(root, 'status'))
  return {
    root,
    wrapAttr: useBlankLabelFallback(host),
    replaced: ['aria-label', 'aria-labelledby'],
    props: () => ({ 'aria-labelledby': owner.ariaLabelledBy() }),
  }
}

export const appendAgentAvatarStatus = (host: HTMLElement) => host.appendChild(statuses.get(host)!)
