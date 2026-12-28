import type { RenderResult } from "../../adapter/types.ts"
import type { AppContext } from "../../app/app.ts"
import { documentsSettled } from "../../app/document-names.ts"
import { renderDeferred } from "../../app/hydrate-on.ts"
import { payloadTypesOf } from "../../app/payload.ts"
import type { HamurEvent } from "../../server/event.ts"
import { taintCheck } from "../../server/taint.ts"
import { settledOf } from "../../shared/deferred.ts"
import { stringify } from "../../shared/serialize.ts"
import { type DeferredValues, settleWithin, type SettlingValues } from "../deferred.ts"
import { replaceDeferred, resolveScript, swapScript } from "../document.ts"
import { placePrehydrateHtml } from "../prehydrate.ts"
import type { DocumentContext } from "./document.ts"
import { respond, type PageOutput } from "./page-document.ts"
import type { PageReads } from "./reads.ts"
import type { StartedPage, RenderedPage } from "./render.ts"
import { inSettleOrder, type ShellContext } from "./shell.ts"

export interface PageStream {
  dev: boolean
  appId: string
  streamTimeout: number
  maskRendered: ShellContext["maskRendered"]
}

export async function streamPage(
  pageContext: PageStream & { documentContext: DocumentContext },
  event: HamurEvent,
  started: StartedPage,
  reads: PageReads,
  rendered: RenderedPage,
  document: PageOutput,
) {
  const { nonce, app } = started
  const { deferred } = reads
  const { result } = rendered
  const held = result.deferred
  const { parts, pending, options } = document
  const { streamTimeout, maskRendered } = pageContext
  const swaps = held?.length
    ? settleWithin(
        held.map((part) => part.value),
        { timeout: streamTimeout, mask: maskRendered(event), signal: event.request.signal },
      )
    : undefined
  const halted = new AbortController()
  const stop = () => {
    deferred?.stop()
    swaps?.stop()
    halted.abort()
  }
  try {
    const sources = [
      ...(deferred && pending?.length ? [resolveScripts(pageContext, event, app, nonce, deferred, pending)] : []),
      ...(swaps && held
        ? [
            swapScripts(pageContext, event, started, {
              held,
              swaps,
              signal: AbortSignal.any([event.request.signal, halted.signal]),
            }),
          ]
        : []),
    ]

    const [single] = sources
    const scripts = sources.length === 1 ? single : inSettleOrder(sources)
    return await respond(pageContext.documentContext, result, parts, { ...options, scripts, stop })
  } catch (error) {
    stop()
    throw error
  }
}

/** The resolve script of each of `pending` as its value settles; a value the serializer refuses is sent as its masked error. */
export function resolveScripts(
  context: PageStream,
  event: HamurEvent,
  app: AppContext | undefined,
  nonce: string | undefined,
  deferred: DeferredValues,
  pending: number[],
): () => Promise<string | undefined> {
  const { dev, appId, maskRendered } = context
  const next = deferred.settling(pending)
  const types = app && payloadTypesOf(app)
  const taint = taintCheck(event, dev)
  return async () => {
    const id = await next()
    if (id === undefined) return undefined
    const settled = settledOf(deferred.promises[id]!)!
    const root = deferred.roots[id]!
    try {
      return resolveScript(
        id,
        settled.status === "fulfilled" ? 0 : 1,
        stringify(settled.status === "fulfilled" ? settled.value : settled.reason, root, undefined, types, taint),
        nonce,
        appId,
      )
    } catch (error) {
      return resolveScript(id, 1, stringify(maskRendered(event)(error), root, undefined, types), nonce, appId)
    }
  }
}

/** The template and swap script of each deferred part as its value settles; a part whose render throws keeps its fallback. */
function swapScripts(
  context: PageStream,
  event: HamurEvent,
  { app, nonce }: StartedPage,
  {
    held,
    swaps,
    signal,
  }: {
    held: NonNullable<RenderResult["deferred"]>
    swaps: SettlingValues
    signal: AbortSignal
  },
): () => Promise<string | undefined> {
  const { appId } = context
  const next = swaps.settling(held.map((_, index) => index))
  let defined = false
  return async () => {
    for (let index = await next(); index !== undefined; index = await next()) {
      const html = await renderPart(context, event, app, held[index]!, swaps.promises[index]!, signal)
      if (html === undefined) continue
      const script = swapScript(
        held[index]!.id,
        app ? placePrehydrateHtml(html, app, nonce) : html,
        nonce,
        !defined,
        appId,
      )
      defined = true
      return script
    }
    return undefined
  }
}

/** A deferred part's HTML for its settled value, rendered again while the files of its documents load, each wait within `app.streamTimeout`; a throw is masked (and logged) and gives `undefined`, as an abort of `signal` does. */
async function renderPart(
  context: PageStream,
  event: HamurEvent,
  app: AppContext | undefined,
  part: NonNullable<RenderResult["deferred"]>[number],
  promise: Promise<unknown>,
  signal: AbortSignal,
): Promise<string | undefined> {
  const { maskRendered, streamTimeout } = context
  const settled = settledOf(promise)!
  try {
    for (;;) {
      const html = renderDeferred(app, () =>
        part.render(settled.status === "fulfilled" ? { value: settled.value } : { error: settled.reason }),
      )
      const loading = app && documentsSettled(app)
      if (!loading) return html
      // The next render throws the error of a file that failed, so this wait rejects for its timeout alone.
      const wait = settleWithin([loading.catch(() => {})], {
        timeout: streamTimeout,
        mask: maskRendered(event),
        signal,
      })
      await wait.all()
      wait.stop()
      if (signal.aborted) return undefined
      await wait.promises[0]
    }
  } catch (error) {
    maskRendered(event)(error)
    return undefined
  }
}

/** The parts of an answer sent whole, each value awaited within `app.streamTimeout` and rendered in place of its placeholder. */
export async function wholeResult(
  context: PageStream,
  event: HamurEvent,
  app: AppContext | undefined,
  { body, deferred: held, ...rest }: RenderResult,
) {
  let html = typeof body === "string" ? body : await new Response(body).text()
  if (!held?.length) return { ...rest, body: html }
  const { streamTimeout, maskRendered, appId } = context
  const waits = settleWithin(
    held.map((part) => part.value),
    { timeout: streamTimeout, mask: maskRendered(event), signal: event.request.signal },
  )
  try {
    await waits.all()
  } finally {
    waits.stop()
  }
  const { signal } = event.request
  signal.throwIfAborted()
  for (const [index, part] of held.entries()) {
    const value = await renderPart(context, event, app, part, waits.promises[index]!, signal)
    signal.throwIfAborted()
    if (value !== undefined) html = replaceDeferred(html, part.id, value, appId)
  }
  return { ...rest, body: html }
}
