import type { MaybePromise } from "../../shared/ready.ts"
import { requestOf, type RequestInput } from "../../shared/request-input.ts"
import type { Platform } from "./response.ts"

/** What the steps of a platform share for one request. */
export class PlatformContext {
  /** The request the app answers; an open step may put another in its place. */
  input: RequestInput
  /** The request as the platform gave it. */
  readonly native: RequestInput
  readonly platform: Platform

  constructor(input: RequestInput, platform: Platform) {
    this.input = input
    this.native = platform.native ?? input
    this.platform = platform
  }

  get request(): Request {
    return requestOf(this.input)
  }

  set request(request: Request) {
    this.input = request
  }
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

type Answer = (request: RequestInput, platform: Platform) => MaybePromise<Response>

/** `app` between the open and the finish steps of the platform. */
export function throughPlatform({ open = [], finish = [] }: PlatformSteps, app: Answer) {
  function answer(request: RequestInput, platform?: Platform): Promise<Response>
  async function answer(request: RequestInput, platform: Platform = {}): Promise<Response | undefined> {
    const ctx = new PlatformContext(request, platform)
    async function serve(): Promise<Response> {
      const { input, native } = ctx
      let response = await app(
        input,
        input === native || platform.native ? platform : { ...platform, native: requestOf(native) },
      )
      // A middleware host may have taken responsibility for answering.
      if (!response) return response
      for (const step of finish) response = await step.run(ctx, response)
      return response
    }
    async function proceed(index: number): Promise<Response | undefined> {
      while (index < open.length) {
        const step = open[index++]
        if (!step) continue
        if (step.kind === "around") return step.run(ctx, () => proceed(index))
        const result = await step.run(ctx)
        if (result) return result
      }
      return serve()
    }
    return proceed(0)
  }
  return answer
}
