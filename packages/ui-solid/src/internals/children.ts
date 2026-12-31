import { createComponent, createMemo, merge } from 'solid-js'
import type { Component } from 'solid-js'
import type { JSX } from '@solidjs/web'

/** A part's `children` followed by `extra`; a function child of the part's state is still called with it. */
export function followedBy(children: unknown, extra: JSX.Element) {
  return typeof children === 'function' && children.length
    ? (state: unknown) => [children(state), extra]
    : [children, extra]
}

type Props = Record<string, any>

/** Keep internal parts mounted while a function child reads the part's reactive state. */
export function withTrailingParts(props: Props, trailing: () => JSX.Element): Props {
  return merge(props, {
    children(state: Props) {
      const content = createMemo(() => {
        const child = props.children
        if (typeof child !== 'function' || !child.length) return child
        // Keep field subscriptions across renders. An unrelated change must not replace focused nodes.
        const view: Props = {}
        for (const name of Object.keys(state)) {
          Object.defineProperty(view, name, {
            enumerable: true,
            get: createMemo(() => state[name]),
          })
        }
        return createMemo(() => child(view))
      })
      return [content, trailing()]
    },
  })
}

export function rootWithStatus(
  { Root, Status }: { Root: Component<any>; Status: Component<{}> },
  props: Props,
): JSX.Element {
  const status = () => createComponent(Status, {})
  return createComponent(Root, withTrailingParts(props, status))
}
