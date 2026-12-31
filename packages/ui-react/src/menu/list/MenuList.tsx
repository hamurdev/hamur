'use client'
import type * as React from 'react'
import { usePart } from '../../internals/primitive'
import { unwrapLazyRenderProp } from '../../internals/useRenderElement'
import { resolveRenderedAriaLabel } from '../../internals/resolveRenderedAriaLabel'
import { useMenuInstance } from '../root/MenuRoot'
import type { BaseUIComponentProps } from '../../internals/types'

function MenuListPart(given: MenuList.Props) {
  const props = { ...given, render: unwrapLazyRenderProp(given.render) }
  const named = resolveRenderedAriaLabel(props as never)
  return usePart(useMenuInstance(), 'list', { ...props, named }, 'div')
}

/**
 * Groups menu items so other content, such as a filter input, can share the popup.
 * Renders a `<div>` element.
 *
 * Documentation: [Base UI Menu](https://base-ui.com/react/components/menu)
 */
export const MenuList = MenuListPart as unknown as React.ForwardRefExoticComponent<
  Omit<MenuList.Props, 'ref'> & React.RefAttributes<HTMLDivElement>
>

export interface MenuListState {}

export interface MenuListProps extends BaseUIComponentProps<'div', MenuListState> {}

export namespace MenuList {
  export type Props = MenuListProps
  export type State = MenuListState
}
