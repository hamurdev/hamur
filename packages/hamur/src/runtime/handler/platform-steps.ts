import { createServer } from "./nitro/server.mjs"
import type { MaybePromise } from "../../shared/ready.ts"
import type { Platform } from "./response.ts"

/** What the steps of a platform share for one request. */
interface PlatformContext {
  /** The request the app answers; an open step may put another in its place. */
  request: Request
  /** The request as the platform gave it. */
  readonly native: Request
  readonly platform: Platform
}

/** Ends the request with a Response, or lets it go on with undefined. */
export interface BeforeStep {
  name: string
  kind: "before"
  run(ctx: PlatformContext): MaybePromise<Response | undefined>
}

/** Wraps what follows it. */
export interface AroundStep {
  name: string
  kind: "around"
  run(ctx: PlatformContext, next: () => Promise<Response | undefined>): MaybePromise<Response | undefined>
}

export type OpenStep = BeforeStep | AroundStep

export interface AnswerStep {
  name: string
  run(ctx: PlatformContext, response: Response): MaybePromise<Response>
}

/** What a preset runs around every answer of its server; an in-process request and `renderPage` run none of it. */
export interface PlatformSteps {
  /** Before the app sees the request; an answer of one is sent as it is. */
  open?: readonly OpenStep[]
  /** On the finished answer, in order. */
  finish?: readonly AnswerStep[]
}

type Answer = (request: Request, platform: Platform) => MaybePromise<Response>

/** `app` between the open and the finish steps of the platform. */
export function throughPlatform({ open = [], finish = [] }: PlatformSteps, app: Answer) {
  interface Context extends PlatformContext {
    serve(): Promise<Response | null>
    failure?: { error: unknown }
    handled?: boolean
    head?: Response
  }
  // H3 treats undefined as "continue". A host taking over a socket or
  // falling through to its own middleware must stop the chain instead.
  const dispatch = createServer<Context>([
    async ({ context, req }, next) => {
      try {
        const response = await next()
        if (response) {
          // H3 strips HEAD bodies. The host needs the original to cancel the stream.
          if (req.method === "HEAD") context.head = response
          return response
        }
        context.handled = true
      } catch (error) {
        // Preserve the host's error policy, including non-Error throws.
        context.failure = { error }
      }
      return null
    },
    ...open.map((step) => async ({ context }: { context: Context }, next: () => Promise<Response | null>) => {
      if (step.kind === "before") return step.run(context)
      return (await step.run(context, async () => (await next()) ?? undefined)) ?? null
    }),
  ])
  function answer(request: Request, platform?: Platform): Promise<Response>
  async function answer(request: Request, platform: Platform = {}): Promise<Response | undefined> {
    const native = platform.native ?? request
    const context: Context = {
      request,
      native,
      platform,
      async serve() {
        const current = context.request
        let response = await app(current, current === native || platform.native ? platform : { ...platform, native })
        if (!response) return null
        for (const step of finish) response = await step.run(context, response)
        return response
      },
    }
    // H3 adds route metadata to its request. Keep the platform Request intact,
    // including the body stream, abort signal and any host-specific fields.
    const response = await dispatch({ url: request.url, method: request.method, headers: request.headers, context })
    if (context.failure) throw context.failure.error
    return context.handled ? undefined : (context.head ?? response)
  }
  return answer
}
