import { bindActions } from '@hamur/ui-dom/actions-ref'
import { onMount } from 'svelte'
import { saveBarActions } from '@hamur/ui-dom/save-bar'
import type { SaveBarActions } from '@hamur/ui-core'
import type { AnyInstance } from '@hamur/ui-core/primitive/index'
import { useIsHydrating } from '../internals/internals.svelte'

type Rest = () => { actionsRef?: { current: SaveBarActions | null } | undefined }

export function useSaveBarRootOptions(uid: string, _rest: Rest) {
  let hydrating = $state(useIsHydrating(uid).value)
  // The forms are read in a microtask after the parts bind, which a hydration delays.
  onMount(() => {
    if (hydrating) setTimeout(() => (hydrating = false))
  })
  return () => ({ hydrating })
}

export function useSaveBarRoot(instance: AnyInstance, _options: unknown, rest: Rest) {
  const actions = saveBarActions(instance)
  $effect(() => bindActions(rest().actionsRef, actions, 'save'))
}
