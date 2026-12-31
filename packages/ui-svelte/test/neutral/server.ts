/**
 * The server side of the neutral layer's `renderToString`, loaded as the server copy of the
 * package (`?bnssr`, see `test/ssr/serverGraph.mts`): it converts a neutral element with the
 * server copy of the adapter and renders it with `render` from `svelte/server`.
 *
 * The Svelte neutral config imports it at the top of the test files that render on the server, and has
 * them wait for the server copy of the parts they loaded, so the adapter can swap the client part in a
 * neutral element for its server copy. The shims a test file can render are loaded here.
 */
import { render } from 'svelte/server'
import type { NeutralElement } from '@hamur/ui-behavior-tests/neutral'
import Root from '../upstream/fixtures/Root.svelte'
import { converter } from './adapter.svelte'
import { useMediaQuery } from '../../src/unstable-use-media-query'

import './shims/CheckboxRootContextProvider.svelte'
import './shims/ColorModeHost.svelte'
import './shims/CompositeItemPart.svelte'
import './shims/CompositeRootContextProvider.svelte'
import './shims/CompositeRootPart.svelte'
import './shims/MenuGroupContextProvider.svelte'
import './shims/MenuRadioGroupContextProvider.svelte'
import './shims/NumberFieldScrubAreaContextProvider.svelte'
import './shims/RenderSnippet.svelte'
import './shims/ToolbarRootContextProvider.svelte'

const registry = globalThis as Record<symbol, unknown>
const RENDERING = Symbol.for('hamur/ssr-rendering')

/** Called by the client adapter's `renderToString`. */
export function renderToString(element: NeutralElement): string {
  registry[RENDERING] = true
  try {
    return render(Root, {
      props: { factory: () => converter.node(element), initialProps: {} },
    }).body
  } finally {
    registry[RENDERING] = false
  }
}

registry[Symbol.for('hamur/ssr-render')] = renderToString

const clientModules = ((registry[Symbol.for('hamur/svelte-modules')] as
  | (() => Promise<unknown>)[]
  | undefined) ??= [])
registry[Symbol.for('hamur/ssr-load')] = () =>
  Promise.all(clientModules.splice(0).map((server) => server()))
// A test file calls a hook by its client import; the shims call the server copy while the
// server renders (`shims/unstable-use-media-query.svelte.ts`).
registry[Symbol.for('hamur/ssr-use-media-query')] = useMediaQuery
