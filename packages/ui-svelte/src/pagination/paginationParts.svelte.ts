import { getContext, setContext } from 'svelte'
import type { AnyInstance } from '@hamur/ui-core/primitive/index'
import type { PaginationEntry } from '@hamur/ui-core'
import { getPaginationControlTag } from '@hamur/ui-dom/pagination'
import type { PaginationApi } from '@hamur/ui-dom/pagination'
import { useLabelled } from '../clipboard/labelled'
import { useDirection } from '../internals/direction.svelte'
import { useInstance, useSelect } from '../internals/primitive.svelte'

type Props = Record<string | symbol, any>

/** The Root's instance, for a part that reads it before `usePart` can name the missing Root. */
export function usePaginationInstance() {
  const instance = useInstance('pagination')
  if (!instance) {
    throw new Error(
      'Base UI: PaginationRootContext is missing. Pagination parts must be placed within <Pagination.Root>.',
    )
  }
  return instance
}

/** The Root's roving focus follows the text direction. */
export function usePaginationRoot(
  instance: AnyInstance,
  _uid: string,
  _options: () => Record<string, any>,
  restProps: () => Props,
) {
  const direction = useDirection()
  const { setRtl } = instance.api as unknown as PaginationApi
  $effect.pre(() => setRtl(direction.value === 'rtl'))
  return restProps
}

/** A control: a link with `getPageHref`, a button otherwise, keyed for the roving focus. */
export function usePaginationControl(slotProps: () => Props, restProps: () => Props, uid: string) {
  const tag = useSelect(usePaginationInstance(), (_, options) => getPaginationControlTag(options))
  return {
    ...useLabelled(() => ({ ...slotProps(), key: uid }), restProps),
    get tag() {
      return tag.value
    },
  }
}

/** A part that takes `aria-label` and `aria-labelledby` as the author's names (PageSize). */
export function usePaginationLabelled(slotProps: () => Props, restProps: () => Props) {
  usePaginationInstance()
  return useLabelled(slotProps, restProps)
}

const entryKey = Symbol('PaginationEntry')

/** The entry a Collection renders, so an Ellipsis knows its side. */
export const providePaginationEntry = (entry: () => PaginationEntry) => setContext(entryKey, entry)

export function usePaginationEllipsis(slotProps: () => Props, restProps: () => Props) {
  const entry = getContext<(() => PaginationEntry) | undefined>(entryKey)
  usePaginationInstance()
  return {
    slot: () => {
      const current = entry?.()
      return {
        ...slotProps(),
        position: current?.type === 'ellipsis' ? current.position : undefined,
      }
    },
    rest: restProps,
  }
}
