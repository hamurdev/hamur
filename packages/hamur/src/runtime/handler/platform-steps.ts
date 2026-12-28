import { quiet, type MaybePromise } from "../../shared/ready.ts"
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

/** Wraps what follows it. Repeated calls to next share one answer for this request. */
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
  if (!open.length && !finish.length) return async (request: Request, platform: Platform = {}) => app(request, platform)

  function answer(request: Request, platform?: Platform): Promise<Response>
  async function answer(request: Request, platform: Platform = {}): Promise<Response | undefined> {
    const native = platform.native ?? request
    const ctx: PlatformContext = { request, native, platform }
    async function serve(): Promise<Response> {
      const { request } = ctx
      let response = await app(request, request === native || platform.native ? platform : { ...platform, native })
      // A middleware host may have taken responsibility for answering.
      if (!response) return response
      for (const step of finish) response = await step.run(ctx, response)
      return response
    }
    async function proceed(index: number): Promise<Response | undefined> {
      while (index < open.length) {
        const step = open[index++]
        if (!step) continue
        if (step.kind === "around") {
          let pending: Promise<Response | undefined> | undefined
          return step.run(ctx, () => {
            if (pending) return pending
            // Publish the promise before entering the next step, which can re-enter this wrapper.
            const gate = Promise.withResolvers<Response | undefined>()
            pending = quiet(gate.promise)
            gate.resolve(proceed(index))
            return pending
          })
        }
        const result = step.run(ctx)
        if (result) {
          const response = await result
          if (response) return response
        }
      }
      return serve()
    }
    return proceed(0)
  }
  return answer
}
