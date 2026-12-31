import { booleanAttribute, computed } from '@angular/core'
import type { Type } from '@angular/core'
import {
  collapsiblePrimitive,
  getCollapsiblePanelAnimationOverride,
} from '@hamur/ui-dom/collapsible'
import { injectDefaultInputs } from '../internals/defaultInputs'
import { panelId, registrar, type PanelIdOwner } from '../internals/panelIds'
import { injectRoot, instanceOf } from '../internals/primitive'
import type { PartHooks } from '../internals/primitive'

export interface CollapsibleRootDefaultInputs {
  defaultOpen?: boolean
}

type Owner = Record<string, any>

export const toOptionalBoolean = (value: unknown) =>
  value === undefined ? undefined : booleanAttribute(value)

export const toId = (value: string | undefined) => value || undefined

export const injectDefaults = (owner: object) =>
  injectDefaultInputs<CollapsibleRootDefaultInputs>(owner.constructor as Type<unknown>)

export function injectCollapsibleRoot(owner: Owner): PartHooks {
  const defaults = injectDefaults(owner)
  return { options: () => ({ defaultOpen: owner.defaultOpen() ?? defaults.defaultOpen }) }
}

export function injectCollapsiblePanel(_owner: object): PartHooks {
  const root = injectRoot(collapsiblePrimitive)
  return { style: () => getCollapsiblePanelAnimationOverride(instanceOf(root)) }
}

export const injectMounted = (owner: Owner) =>
  computed(() => owner.state().open || owner.state().transitionStatus === 'ending')

export const callApi = (name: 'toggle' | 'setMounted' | 'setOpen') => {
  const root = injectRoot(collapsiblePrimitive)
  return (...args: any[]) => (instanceOf(root).api as any)[name](...args)
}

export const injectOpenChange = (owner: Owner) => (open: boolean, details: unknown) =>
  owner.openChange.emit({ open, details })

export const injectDefaultPanelId = () => `${injectRoot(collapsiblePrimitive).id}-panel`

export const injectPanelId = (owner: PanelIdOwner) =>
  panelId(owner, injectRoot(collapsiblePrimitive))
export const injectSetPanelIdState = () => registrar(injectRoot(collapsiblePrimitive))
