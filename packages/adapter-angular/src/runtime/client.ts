import { ErrorHandler, ɵresetCompiledComponents as resetCompiledComponents, type ApplicationRef } from "@angular/core"
import { holdPendingParts, reportClientError, setAdapterInstance } from "hamur/adapter"
import type { ClientContext } from "hamur/adapter"
import type { AppContext, HamurError } from "hamur/app"
import { pushAppHost } from "../app-host.ts"
import { HamurApp } from "../app.ts"
import { createState, setupOf, type HamurState } from "../context.ts"
import { boundaryKey, maskInPlace } from "../mask.ts"
import { devHydration, type HydrationWatch } from "./hydration.ts"
import { applicationHost, browserApplication } from "./application.ts"

export { documentNonce } from "./application.ts"

// A .ts edit reaches the client entry, which evaluates the edited class beside the old one before it reloads the page.
if (import.meta.hot) import.meta.hot.on("bun:beforeUpdate", () => resetCompiledComponents())

/** A throw outside a level (a listener, an effect) is reported and the page stays; in dev it reaches the overlay. */
export class ClientErrors extends ErrorHandler {
  private readonly viewErrors = new WeakSet<object>()
  private caught = 0

  /** `hydrating`: until the hydrated app is stable, a caught error stands for the `@error` block the server rendered. */
  constructor(
    private readonly app: AppContext,
    public hydrating = false,
    private readonly watch?: HydrationWatch,
  ) {
    super()
  }

  override handleError(error: unknown): void {
    // A hydration mismatch shows in the hydration panel instead of the error overlay; app:error still gets it.
    if (this.watch?.failed(error)) {
      reportClientError(this.app, error, { render: false })
      return
    }
    if (import.meta.hot && typeof reportError === "function") reportError(error)
    else console.error(error)
    reportClientError(this.app, error, { render: false })
  }

  /**
   * An `@boundary` caught it and shows its `@error` block: `app:error` hears it once, the page stays. While hydrating the block
   * shows the masked error, the text the server rendered there, since Angular creates that block again (A6).
   */
  override onViewError(error: Error): void {
    if (this.viewErrors.has(error)) return
    this.viewErrors.add(error)
    reportClientError(this.app, error, { render: false, source: "render" })
    if (import.meta.hot && typeof reportError === "function") reportError(error)
    if (!this.hydrating) return
    const key = boundaryKey(this.caught++)
    const shown = this.app.state.get<HamurError>(key)
    if (shown === undefined) return
    this.app.state.set(key, undefined)
    maskInPlace(error, shown)
  }
}

let running: { appRef: ApplicationRef; state: HamurState } | undefined

async function start(ctx: ClientContext, hydrating: boolean): Promise<void> {
  running?.appRef.destroy()
  running = undefined
  const { setup, bootstrapped } = setupOf(ctx.app)
  await setAdapterInstance(ctx.app, setup)
  const state = createState(ctx)
  const watch = hydrating ? devHydration.watch?.(ctx.root, () => ctx.navigator.currentRoute.name) : undefined
  const errors = new ClientErrors(ctx.app, hydrating, watch)
  // A level throws while Angular walks the view; the error page's update ticks, which inside that tick is NG0101.
  // The page's level catches a hydration mismatch Angular throws while it creates the page, so it reaches here, not the ErrorHandler.
  const fail = (error: unknown) => {
    const mismatch = watch?.failed(error) ?? false
    queueMicrotask(() =>
      reportClientError(ctx.app, error, mismatch ? { render: false, source: "render" } : { render: true }),
    )
  }
  const appRef = await browserApplication(ctx.app, state, setup, { id: "hamur", hydrating, errors, fail })
  bootstrapped(appRef.injector)
  running = { appRef, state }
  if (hydrating) {
    let stable = false
    appRef.isStable.subscribe((value) => (stable = value))
    // Angular listens in a `@defer` part before the render that sets its inputs, and is not stable in between; `ngb` marks what is in a part until it hydrated.
    holdPendingParts(() => (stable ? [] : [...ctx.root.querySelectorAll("[ngb]")]))
  }
  const host = applicationHost(ctx.root, hydrating)
  try {
    appRef.bootstrap(HamurApp, host)
  } catch (error) {
    if (!watch?.failed(error)) throw error
  }
  await appRef.whenStable()
  errors.hydrating = false
}

/** Hydrates the server's `<hamur-app>`; event replay replays the clicks made before. */
export function hydrate(ctx: ClientContext): Promise<void> {
  return start(ctx, true)
}

/** `ssr: false`: a new `<hamur-app>` appended to the root, without hydration. */
export function mount(ctx: ClientContext): Promise<void> {
  pushAppHost(ctx.head, false)
  ctx.head.apply()
  return start(ctx, false)
}

/** Resolves once the new tree is in the DOM and the page's pending tasks settled. */
export async function update(ctx: ClientContext): Promise<void> {
  if (!running) throw new Error("update() called before hydrate() or mount()")
  running.state.write(ctx)
  running.appRef.tick()
  await running.appRef.whenStable()
}

export { clientComponentOnClient as clientComponent } from "../wrapper.ts"
