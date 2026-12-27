import type { ApplicationRef } from "@angular/core"
import { reportIslandError, setAdapterInstance } from "hamur/adapter"
import type { IslandContext } from "hamur/adapter"
import { HamurApp } from "../app.ts"
import { createState, islandSource, setupOf, type HamurState } from "../context.ts"
import { ClientErrors } from "./client.ts"
import { applicationHost, browserApplication } from "./application.ts"

interface Running {
  appRef?: ApplicationRef
  state: HamurState
  component: unknown
  ctx: IslandContext
}

const islands = new WeakMap<Element, Running>()

/** `ClientErrors` of an island's application: an error outside a level is uncaught, as a React island's event handler throw is, so it reaches `window`. */
class IslandErrors extends ClientErrors {
  override handleError(error: unknown): void {
    if (typeof reportError === "function") reportError(error)
    else console.error(error)
  }
}

/** `Island`: the island as an application of its own, its `APP_ID` the island's `idPrefix`, as `renderComponent` rendered it. */
async function start(
  el: Element,
  component: unknown,
  props: Record<string, unknown>,
  ctx: IslandContext,
  hydrating: boolean,
): Promise<void> {
  islands.get(el)?.appRef?.destroy()
  const running: Running = { state: createState(islandSource(component, props, ctx)), component, ctx }
  islands.set(el, running)
  const { setup, bootstrapped } = setupOf(ctx.app)
  await setAdapterInstance(ctx.app, setup)
  const appRef = await browserApplication(ctx.app, running.state, setup, {
    id: ctx.idPrefix,
    hydrating,
    errors: new IslandErrors(ctx.app),
    fail: (error) => reportIslandError(ctx.app, el, error, { render: true }),
  })
  // An unmountIsland during the awaits found no application yet; starting now would leave one live on a removed element.
  if (islands.get(el) !== running) return void appRef.destroy()
  running.appRef = appRef
  bootstrapped(appRef.injector)
  const host = applicationHost(el, hydrating)
  appRef.bootstrap(HamurApp, host)
  await appRef.whenStable()
}

/** Hydrates the island's server HTML in `el`; event replay, scoped to `el`, replays the clicks made inside it before. */
export function hydrateIsland(
  el: Element,
  component: unknown,
  props: Record<string, unknown>,
  ctx: IslandContext,
): Promise<void> {
  markServerContents(el.ownerDocument)
  return start(el, component, props, ctx, true)
}

/**
 * Angular hydrates only a document whose body holds the `<!--nghm-->` comment its server render writes. The page of another
 * library has none, as an island's render leaves it out: the island's own server HTML is what it hydrates.
 */
function markServerContents(document: Document): void {
  for (const node of document.body.childNodes)
    if (node.nodeType === Node.COMMENT_NODE && node.textContent?.trim() === "nghm") return
  document.body.prepend(document.createComment("nghm"))
}

/** Mounts the island into `el` in place of the fallback it holds. */
export function mountIsland(
  el: Element,
  component: unknown,
  props: Record<string, unknown>,
  ctx: IslandContext,
): Promise<void> {
  el.replaceChildren()
  return start(el, component, props, ctx, false)
}

export function unmountIsland(el: Element): void {
  islands.get(el)?.appRef?.destroy()
  islands.delete(el)
}

/** Gives the island's application new props, which keeps its state. */
export async function updateIsland(el: Element, props: Record<string, unknown>): Promise<void> {
  const running = islands.get(el)
  if (!running) return
  running.state.write(islandSource(running.component, props, running.ctx))
  // Still being created: the application bootstraps over the state written here.
  if (!running.appRef) return
  running.appRef.tick()
  await running.appRef.whenStable()
}
