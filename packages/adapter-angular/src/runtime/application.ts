import { APP_ID, CSP_NONCE, ErrorHandler, type Provider } from "@angular/core"
import {
  createApplication,
  provideClientHydration,
  withEventReplay,
  withNoHttpTransferCache,
} from "@angular/platform-browser"
import type { AppContext } from "hamur/app"
import { hamurProviders, type AngularSetup, type HamurState } from "../context.ts"

const HOST = "hamur-app"

/** The nonce a browser keeps as the DOM property of a script the server wrote. */
export const documentNonce = (): string | null =>
  document.querySelector<HTMLScriptElement>("script[nonce]")?.nonce || null

export function browserApplication(
  app: AppContext,
  state: HamurState,
  setup: AngularSetup,
  options: {
    id: string
    hydrating: boolean
    errors: ErrorHandler
    fail: (error: unknown) => void
  },
) {
  const providers: Provider[] = [
    { provide: APP_ID, useValue: options.id },
    { provide: CSP_NONCE, useValue: documentNonce() },
    { provide: ErrorHandler, useValue: options.errors },
    ...hamurProviders(app, state, options.fail),
  ]
  return createApplication({
    providers: [
      ...(options.hydrating ? [provideClientHydration(withEventReplay(), withNoHttpTransferCache())] : []),
      ...providers,
      ...setup.providers,
    ],
  })
}

export function applicationHost(root: Element, hydrating: boolean): Element {
  const host = root.querySelector(`:scope > ${HOST}`)
  if (hydrating && host) return host
  host?.remove()
  return root.appendChild(document.createElement(HOST))
}
