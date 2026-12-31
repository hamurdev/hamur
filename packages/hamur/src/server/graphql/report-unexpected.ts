import { mapLimited } from "../../shared/map-limited.ts"
import { reportError, useLogger, type HamurEvent } from "../event.ts"
import type { GraphQLError } from "./errors.ts"

export type OnGraphQLError = (error: unknown, event: HamurEvent) => void | Promise<void>

/** Hands each unexpected error to `onError`, started in order with a limited number in flight; a hook that fails is logged and stops no other. */
export async function reportUnexpected(
  errors: GraphQLError[],
  event: HamurEvent,
  onError: OnGraphQLError = (cause, caller) => reportError(caller, cause, "graphql"),
): Promise<void> {
  await mapLimited(
    errors.filter((error) => error.unexpected),
    async (error) => {
      try {
        await onError(error.cause ?? error, event)
      } catch (hookError) {
        useLogger(event).error(hookError, undefined, { phase: "hook" })
      }
    },
  )
}
