import { mediaType } from "../server/media-type.ts"
import type { AppHandler } from "./bun.ts"

export function backgroundWork(handler: AppHandler) {
  const later: Promise<unknown>[] = []
  const waitUntil = (promise: Promise<unknown>) => void later.push(promise)
  const drain = async () => {
    while (later.length) await Promise.allSettled(later.splice(0))
    await handler.flush?.()
  }
  let pending: Promise<void> | undefined
  return { waitUntil, settle: () => (pending ??= drain()) }
}

export async function finish<T>(answer: Promise<T>, settle: () => Promise<void>): Promise<T> {
  let result: T
  try {
    result = await answer
  } catch (error) {
    try {
      await settle()
    } catch {
      // The failed answer is the error the host must see.
    }
    throw error
  }
  await settle()
  return result
}

export function platformCalls(handler: AppHandler, request: Request, address: string | undefined) {
  const { waitUntil, settle } = backgroundWork(handler)
  const fetch = async () => handler.fetch(request, { address, waitUntil })
  return { response: fetch(), settle }
}

export function finishCall<T>(
  call: ReturnType<typeof platformCalls>,
  convert: (response: Response) => Promise<T>,
): Promise<T> {
  return finish(call.response.then(convert), call.settle)
}

const TEXT_TYPE = /^(?:text\/|application\/(?:json|xml|javascript|ecmascript|x-javascript)\b)|\+(?:json|xml)\b/

/** Whether the body of an answer goes out as text rather than base64: a text type that is not content-encoded. */
const isText = (headers: Headers): boolean => {
  const type = mediaType(headers.get("content-type"))
  const encoding = headers.get("content-encoding")
  return TEXT_TYPE.test(type) && (!encoding || encoding.toLowerCase() === "identity")
}

const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true })

export function wireBody(headers: Headers, bytes: Uint8Array): { body: string; bodyEncoding: "text" | "base64" } {
  if (!bytes.length) return { body: "", bodyEncoding: "text" }
  if (isText(headers)) {
    try {
      return { body: decoder.decode(bytes), bodyEncoding: "text" }
    } catch {}
  }
  return {
    body: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64"),
    bodyEncoding: "base64",
  }
}
